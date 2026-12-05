export const mix = (a, b, t) => a + (b - a) * t;
export const add = (a, b) => a.map((v, i) => v + b[i]);
export const sub = (a, b) => a.map((v, i) => v - b[i]);
export const scale = (a, k) => a.map(v => v * k);
export const norm = a => Math.hypot(...a);
export const rad = deg => deg * Math.PI / 180;
export function yawPoint([x,y,z], angle) {
  return [x*Math.cos(angle)+z*Math.sin(angle), y, z*Math.cos(angle)-x*Math.sin(angle)];
}
export const rest = {pelvis:[0,4,0], neck:[0,14,0], crown:[0,22,0]};
for (const [side, sign] of [['L',1],['R',-1]]) {
  Object.assign(rest, {
    ['shoulder'+side]:[3.5*sign,12,0], ['elbow'+side]:[7*sign,8.5,0],
    ['wrist'+side]:[10*sign,5.5,0], ['hip'+side]:[2.5*sign,7,0],
    ['knee'+side]:[2.5*sign,4,0], ['ankle'+side]:[2.5*sign,1,0]
  });
}
export const chains = [['pelvis','neck','crown'], ...['L','R'].flatMap(s=>[
  ['neck','shoulder'+s,'elbow'+s,'wrist'+s], ['pelvis','hip'+s,'knee'+s,'ankle'+s]
])];
function swing([x,y,z], pitch, roll) {
  const dy = y*Math.cos(pitch)-z*Math.sin(pitch);
  return [x*Math.cos(roll)-dy*Math.sin(roll), x*Math.sin(roll)+dy*Math.cos(roll), y*Math.sin(pitch)+z*Math.cos(pitch)];
}
export function demo(name, phase) {
  if (name === 'rest') return rest;
  const t = phase*2*Math.PI, walk = name === 'walk';
  const twist = (walk ? .11 : .36)*Math.sin(t);
  const bob = walk ? .6*(1-Math.cos(2*t)) : .4*Math.sin(t);
  const pose = {};
  for (const k of ['pelvis','neck','crown']) pose[k] = add(rest[k],[0,bob,0]);
  for (const [s, sign] of [['L',1],['R',-1]]) {
    const beat = sign*Math.sin(t);
    pose['shoulder'+s] = add(yawPoint(rest['shoulder'+s],twist),[0,bob,0]);
    pose['hip'+s] = add(rest['hip'+s],[0,bob,0]);
    function segment(parent,child,pitch,roll,turn=0) {
      const v = sub(rest[child+s],rest[parent+s]);
      pose[child+s] = add(pose[parent+s],yawPoint(swing(v,pitch,roll),turn));
    }
    const lift = (1+Math.sin(t))*.5;
    segment('shoulder','elbow',walk ? .72*beat : -.95*lift,walk ? 0 : sign*(s==='L'?1.9:.3)*lift,twist);
    segment('elbow','wrist',walk ? .72*beat-.32 : -1.15*lift,walk ? 0 : sign*(s==='L'?2.8:.6)*lift,twist);
    segment('hip','knee',walk ? -.80*beat : 0,0);
    segment('knee','ankle',walk ? -.65*beat+.82*Math.max(0,-beat) : 0,0);
  }
  return pose;
}

// Hamilton product. BVH rotation channels are applied in their declared order.
export function product([x,y,z,w],[a,b,c,d]) {
  return [w*a+x*d+y*c-z*b,w*b-x*c+y*d+z*a,w*c+x*b-y*a+z*d,w*d-x*a-y*b-z*c];
}
export function rotate(q, p) {
  return product(product(q,[...p,0]),[-q[0],-q[1],-q[2],q[3]]).slice(0,3);
}
export function slerp(a,b,t) {
  let dot=a.reduce((s,x,i)=>s+x*b[i],0);
  if (dot<0) { b=scale(b,-1); dot=-dot; }
  if (dot>.9995) { const q=a.map((v,i)=>mix(v,b[i],t)); return scale(q,1/norm(q)); }
  const arc=Math.acos(dot);
  return add(scale(a,Math.sin((1-t)*arc)/Math.sin(arc)),scale(b,Math.sin(t*arc)/Math.sin(arc)));
}
const aliases = {pelvis:['hips','pelvis','hip','root'], neck:['neck','neck1','neck01'], crown:['head','head01']};
for (const [s,side] of [['L','left'],['R','right']]) {
  for (const [key, choices] of Object.entries({shoulder:['arm','upperarm','uparm'],elbow:['forearm','lowerarm'],wrist:['hand','wrist'],hip:['upleg','upperleg','thigh','hipjoint'],knee:['leg','lowerleg','shin'],ankle:['foot','ankle']})) {
    aliases[key+s]=choices.flatMap(x=>[side+x,s.toLowerCase()+x,x+s.toLowerCase()]);
  }
}
export function parseBVH(text) {
  const tokens=text.trim().split(/\s+/), nodes=[];
  let at=0, channels=0;
  const take=()=>tokens[at++];
  function expect(w) { if(take()!==w) throw Error('BVH 格式错误，预期 '+w); }
  function number() { const v=Number(take()); if(!Number.isFinite(v)) throw Error('BVH 包含无效数值'); return v; }
  function joint(parent) {
    const name=take(); expect('{'); expect('OFFSET');
    const node={name,parent,offset:[number(),number(),number()],channels:[],start:channels};
    const index=nodes.push(node)-1;
    expect('CHANNELS'); const count=number();
    if (!Number.isInteger(count)||count<0||count>6) throw Error('BVH 通道数量无效');
    for(let j=0;j<count;j++){const ch=take();if(!/^[XYZ](position|rotation)$/.test(ch))throw Error('未知 BVH 通道 '+ch);node.channels.push(ch);}
    channels+=count;
    while(tokens[at]==='JOINT'){at++;joint(index);}
    if(tokens[at]==='End'){at++;expect('Site');expect('{');expect('OFFSET');number();number();number();expect('}');}
    expect('}');
  }
  expect('HIERARCHY');expect('ROOT');joint(-1);expect('MOTION');expect('Frames:');
  const frames=number();expect('Frame');expect('Time:');const dt=number();
  if(!Number.isSafeInteger(frames)||frames<1||dt<=0||!channels||tokens.length-at!==frames*channels) throw Error('BVH 帧数、时间或通道数据不匹配');
  const values=Float64Array.from({length:frames*channels},number);
  const simple=nodes.map(n=>n.name.toLowerCase().split(':').at(-1).replace(/^mixamorig/,'').replace(/[^a-z0-9]/g,''));
  const map={};
  for (const [key,names] of Object.entries(aliases)) {
    map[key]=names.map(n=>simple.indexOf(n)).find(i=>i>=0);
    if(map[key]===undefined)throw Error('缺少可映射的人体关节 '+key+'。源骨名：'+nodes.map(n=>n.name).join(', '));
  }
  function local(node,frame) {
    let p=node.offset.slice(),q=[0,0,0,1];
    node.channels.forEach((ch,i)=>{
      const axis='XYZ'.indexOf(ch[0]),value=values[frame*channels+node.start+i];
      const v=[0,0,0];
      if(ch.endsWith('position')) {v[axis]=value;p=add(p,rotate(q,v));}
      else {const angle=rad(value)/2;v[axis]=Math.sin(angle);q=product(q,[...v,Math.cos(angle)]);}
    });
    return {p,q};
  }
  function world(time) {
    const frame=((time/dt)%frames+frames)%frames, i=Math.floor(frame), f=frame-i;
    const pts=[], rotations=[];
    nodes.forEach((n,k)=>{
      const a=local(n,i), b=local(n,(i+1)%frames);
      const p=a.p.map((v,k)=>mix(v,b.p[k],f)), q=slerp(a.q,b.q,f);
      pts[k]=n.parent<0?p:add(pts[n.parent],rotate(rotations[n.parent],p));
      rotations[k]=n.parent<0?q:product(rotations[n.parent],q);
    });
    return Object.fromEntries(Object.entries(map).map(([k,i])=>[k,pts[i]]));
  }
  const initial=world(0), stature=norm(sub(initial.neck,initial.pelvis));
  if(stature<1e-5)throw Error('BVH 髋部与颈部重合');
  function sample(seconds) {
    const raw=world(seconds), lateral=sub(raw.shoulderL,raw.shoulderR);
    const heading=Math.atan2(-lateral[2],lateral[0]);
    const pose={pelvis:add(rest.pelvis,[0,(raw.pelvis[1]-initial.pelvis[1])*10/stature,0])};
    function link(from,to) {
      const axis=sub(raw[to],raw[from]), length=norm(axis);
      const native=sub(rest[to],rest[from]);
      pose[to]=add(pose[from],length>1e-6?scale(axis,norm(native)/length):yawPoint(native,heading));
    }
    link('pelvis','neck');link('neck','crown');
    for(const s of ['L','R']){
      // GT's shoulder and hip pivots are artistic offsets around the torso.
      pose['shoulder'+s]=add(pose.neck,yawPoint(sub(rest['shoulder'+s],rest.neck),heading));
      pose['hip'+s]=add(pose.pelvis,yawPoint(sub(rest['hip'+s],rest.pelvis),heading));
      link('shoulder'+s,'elbow'+s);link('elbow'+s,'wrist'+s);
      link('hip'+s,'knee'+s);link('knee'+s,'ankle'+s);
    }
    return pose;
  }
  return {duration:frames*dt, frames, sample};
}
