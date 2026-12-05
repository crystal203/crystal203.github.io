import {add,mix,norm,product,rad,rest,rotate,scale,slerp,sub} from './motion.mjs';

const readName=new TextDecoder('shift_jis');
const identity=[0,0,0,1],zero=[0,0,0],fps=30;
const clamp=(x,lo=0,hi=1)=>Math.min(hi,Math.max(lo,x));
const nameKey=name=>name.normalize('NFKC').toLowerCase().replace(/\s/g,'');
const handed=['L','R'];

export function parseVMD(input){
  const bytes=input instanceof Uint8Array?input:new Uint8Array(input);
  const data=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  let offset=0,maxFrame=0;
  function requireBytes(n){if(n>bytes.length-offset)throw Error('VMD 数据不完整');}
  function name(n){
    requireBytes(n);const raw=bytes.subarray(offset,offset+n);offset+=n;
    const end=raw.indexOf(0);return readName.decode(end<0?raw:raw.subarray(0,end)).trim();
  }
  function uint(){requireBytes(4);const x=data.getUint32(offset,true);offset+=4;return x;}
  function float(){const x=data.getFloat32(offset,true);offset+=4;if(!Number.isFinite(x))throw Error('VMD 含无效关键帧数值');return x;}
  function rows(stride,fn){
    const count=uint();requireBytes(count*stride);
    for(let i=0;i<count;i++)fn();
    return count;
  }
  const header=name(30);
  if(!/^Vocaloid Motion Data (?:0002|file)$/i.test(header))throw Error('不支持的 VMD 文件头');
  const model=name(header.endsWith('0002')?20:10);
  const bones=new Map(),morphs=new Map(),ik=new Map();
  function frame(){const n=uint();maxFrame=Math.max(maxFrame,n);return n;}
  function append(map,key,value){
    if(!map.has(key))map.set(key,[]);
    map.get(key).push(value);
  }
  const boneKeys=rows(111,()=>{
    const key=nameKey(name(15)),n=frame();
    const p=[float(),float(),-float()],q=[-float(),-float(),float(),float()],length=norm(q);
    const curve=bytes.slice(offset,offset+16);offset+=64;
    append(bones,key,{n,p,q:length>1e-7?scale(q,1/length):identity,curve});
  });
  const morphKeys=rows(23,()=>{
    const key=nameKey(name(15)),n=frame();append(morphs,key,{n,weight:float()});
  });
  if(!bones.size&&!morphs.size)throw Error('VMD 没有人物骨骼或表情关键帧');
  for(const stride of [61,28,9]){
    if(offset===bytes.length)break;
    const count=uint();requireBytes(count*stride);offset+=count*stride;
  }
  if(offset<bytes.length){
    const states=uint();
    for(let i=0;i<states;i++){
      const n=frame();requireBytes(1);offset++;
      rows(21,()=>{const key=nameKey(name(20)),on=bytes[offset++]!==0;append(ik,key,{n,on});});
    }
  }
  for(const map of [bones,morphs,ik])for(const [key,track] of map){
    const frames=new Map(track.map(k=>[k.n,k]));
    map.set(key,[...frames.values()].sort((a,b)=>a.n-b.n));
  }
  return makeClip({model,bones,morphs,ik,maxFrame,boneKeys,morphKeys});
}

function bracket(keys,t){
  if(t<=keys[0].n)return [keys[0],keys[0],0];
  const last=keys.at(-1);
  if(t>=last.n)return [last,last,0];
  let a=0,b=keys.length-1;
  while(b-a>1){const m=(a+b)>>>1;if(keys[m].n<=t)a=m;else b=m;}
  return [keys[a],keys[b],(t-keys[a].n)/(keys[b].n-keys[a].n)];
}
function bezier(value,curves,channel){
  if(value<=0||value>=1)return value;
  const [x1,y1,x2,y2]=[0,4,8,12].map(i=>clamp(curves[channel+i]/127));
  if(x1===y1&&x2===y2)return value;
  const cubic=(u,a,b)=>u*(3*(1-u)*((1-u)*a+u*b)+u*u);
  let lo=0,hi=1;
  for(let i=0;i<12;i++){
    const m=(lo+hi)/2;if(cubic(m,x1,x2)<value)lo=m;else hi=m;
  }
  return cubic((lo+hi)/2,y1,y2);
}
function keySampler(map,names){
  const track=names.map(n=>map.get(nameKey(n))).find(Boolean);
  return track??null;
}
function boneAt(keys,time){
  if(!keys)return {p:zero,q:identity};
  const [a,b,t]=bracket(keys,time);
  if(!t)return a;
  return {p:a.p.map((v,i)=>mix(v,b.p[i],bezier(t,b.curve,i))),
    q:slerp(a.q,b.q,bezier(t,b.curve,3))};
}
function morphAt(keys,time){
  if(!keys||time<keys[0].n)return 0;
  const [a,b,t]=bracket(keys,time);return clamp(mix(a.weight,b.weight,t));
}
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
function unit(a,fallback=zero){const n=norm(a);return n>1e-7?scale(a,1/n):fallback;}
function perpendicular(a,axis){return sub(a,scale(axis,dot(a,axis)));}
function targetKnee(hip,knee,foot,target,forward,l1,l2){
  // Preserve segment lengths and the authored knee plane. A straight FK
  // leg has an ambiguous pole, so use the model's forward direction there.
  const delta=sub(target,hip),axis=unit(delta,unit(sub(foot,hip),[0,-1,0]));
  const distance=clamp(norm(delta),Math.abs(l1-l2)+.0001,l1+l2-.0001);
  const along=(distance*distance+l1*l1-l2*l2)/(2*distance);
  const height=Math.sqrt(Math.max(0,l1*l1-along*along));
  const k=perpendicular(sub(knee,hip),axis),f=perpendicular(forward,axis);
  const pole=unit(norm(k)>.12&&dot(k,f)>.04?k:f,unit(perpendicular([1,0,0],axis),[0,1,0]));
  return {knee:add(add(hip,scale(axis,along)),scale(pole,height)),foot:add(hip,scale(axis,distance))};
}

// Standard Miku v2 humanoid rest pivots, in MMD units with Z reflected.
// Optional waist and upper-spine tracks extend the same hierarchy.
const pivots={
  center:[0,8,0],top:[0,13.30119,.25528],lower:[0,13.24258,.25527],
  neck:[0,16.4181,0],head:[0,16.7985,0],crown:[0,18.65,0]
};
const limb={
  shoulder:[.13636,16.12999,-.26489],arm:[.89077,15.68909,-.31783],
  elbow:[3.59064,14.14799,-.28157],wrist:[5.26957,12.72503,-.27202],
  hip:[.79681,10.75273,.07274],knee:[.67368,5.92708,.05348],foot:[.87542,1.34,0]
};
const legLength=norm(sub(limb.hip,limb.knee))+norm(sub(limb.knee,limb.foot));
const groundScale=(norm(sub(rest.hipL,rest.kneeL))+norm(sub(rest.kneeL,rest.ankleL)))/legLength;
function makeClip({model,bones,morphs,ik,maxFrame,boneKeys,morphKeys}){
  const bind=(...names)=>keySampler(bones,names);
  const morph=(...names)=>{
    const tracks=names.map(n=>morphs.get(nameKey(n))).filter(Boolean);
    return tracks.find(keys=>keys.some(k=>k.weight>.001))??tracks[0];
  };
  const center=bind('センター','center'),root=bind('全ての親','all parent','root'),groove=bind('グルーブ','groove');
  const waist=bind('腰','waist'),top=bind('上半身','upper body','spine'),top2=bind('上半身2','upper body2','chest'),top3=bind('上半身3','upper body3','upperchest');
  const lower=bind('下半身','lower body','hips'),neck=bind('首','neck'),head=bind('頭','head');
  const limbs={};
  for(const [s,j,e] of [['L','左','left'],['R','右','right']]){
    const find=(jp,en)=>bind(j+jp,e+en,en+s);
    limbs[s]={
      shoulder:find('肩','shoulder'),arm:find('腕','arm'),twist:find('腕捩','armtwist'),
      elbow:find('ひじ','elbow'),handTwist:find('手捩','wristtwist'),wrist:find('手首','wrist'),
      hip:find('足','leg'),knee:find('ひざ','knee'),foot:find('足首','ankle'),footIK:find('足IK','legik'),
      switches:keySampler(ik,[j+'足IK',e+'legik']),eye:find('目','eye')
    };
  }
  const bothEyes=bind('両目','eyes','botheyes');
  const vowelKeys={A:morph('あ','a'),E:morph('え','e','えー'),I:morph('い','i'),O:morph('お','o'),U:morph('う','u')};
  const blinkKeys=[morph('まばたき','瞬き','blink'),morph('笑い','笑い目','smileeyes')];
  const winks={
    L:[morph('ウィンク','ウインク','wink'),morph('ウィンク2','ウインク2')],
    R:[morph('ウィンク右','ウインク右','winkright'),morph('ウィンク2右','ウインク2右')]
  };
  const hasMotion=[center,root,groove,top,top2,lower,neck,head,
    ...handed.flatMap(s=>['arm','elbow','hip','footIK'].map(k=>limbs[s][k]))].some(Boolean);
  const varies=keys=>Boolean(keys?.length>1&&keys.some(k=>Math.abs(dot(k.q,keys[0].q))<.999999));
  const activeMorph=keys=>keys?.some(k=>k.weight>.001);
  const channels={bones:hasMotion,eyes:[bothEyes,...handed.map(s=>limbs[s].eye)].some(Boolean),
    movingEyes:[bothEyes,...handed.map(s=>limbs[s].eye)].some(varies),
    blink:blinkKeys.some(activeMorph)||handed.some(s=>winks[s].some(activeMorph)),
    mouth:Object.keys(vowelKeys).filter(k=>activeMorph(vowelKeys[k])),
    ik:handed.filter(s=>limbs[s].footIK)};
  if(!hasMotion&&!channels.eyes&&!channels.blink&&!channels.mouth.length)
    throw Error('VMD 没有可识别的人体骨骼、眼球或口型通道');
  const frameAt=seconds=>clamp(seconds*fps,0,maxFrame);
  const standingCenter=pivots.center,spine2Fraction=top2 ? .48 : 0,spine3Fraction=top3 ? .28 : 0;
  function world(t){
    const global=boneAt(root,t);
    function attach(parent,offset,keys){
      const key=boneAt(keys,t);
      return {p:add(parent.p,rotate(parent.q,add(offset,key.p))),q:product(parent.q,key.q)};
    }
    const cog=attach(attach(global,standingCenter,center),zero,groove);
    const belt=attach(cog,sub(pivots.lower,standingCenter),waist);
    const hips=attach(belt,zero,lower);
    const firstSpine=attach(belt,sub(pivots.top,pivots.lower),top);
    const spineOffset=sub(pivots.neck,pivots.top);
    const second=attach(firstSpine,scale(spineOffset,spine2Fraction),top2);
    const chest=attach(second,scale(spineOffset,spine3Fraction),top3);
    const n=attach(chest,scale(spineOffset,1-spine2Fraction-spine3Fraction),neck);
    const h=attach(n,sub(pivots.head,pivots.neck),head);
    const pose={cog,hips,chest,neck:n,head:h,crown:attach(h,sub(pivots.crown,pivots.head),null)};
    for(const [s,sign] of [['L',1],['R',-1]]){
      const k=limbs[s],at=name=>[sign*limb[name][0],limb[name][1],limb[name][2]];
      const shoulder=attach(chest,sub(sub(at('shoulder'),pivots.top),scale(spineOffset,spine2Fraction+spine3Fraction)),k.shoulder);
      const arm=attach(shoulder,sub(at('arm'),at('shoulder')),k.arm);
      const elbow=attach(attach(arm,zero,k.twist),sub(at('elbow'),at('arm')),k.elbow);
      const wrist=attach(attach(elbow,zero,k.handTwist),sub(at('wrist'),at('elbow')),k.wrist);
      const hip=attach(hips,sub(at('hip'),pivots.lower),k.hip);
      const knee=attach(hip,sub(at('knee'),at('hip')),k.knee);
      const foot=attach(knee,sub(at('foot'),at('knee')),k.foot);
      const footEnabled=k.footIK&&(!k.switches||t<k.switches[0].n||bracket(k.switches,t)[0].on);
      const ikPose=footEnabled?targetKnee(hip.p,knee.p,foot.p,attach(global,at('foot'),k.footIK).p,
        rotate(hips.q,[0,0,1]),norm(sub(at('hip'),at('knee'))),norm(sub(at('knee'),at('foot')))):null;
      pose[s]={arm,elbow,wrist,hip,knee:ikPose?.knee??knee.p,foot:ikPose?.foot??foot.p};
    }
    return pose;
  }
  const initial=world(0);
  function sample(seconds){
    if(!hasMotion)return rest;
    const raw=world(frameAt(seconds));
    const pose={pelvis:add(rest.pelvis,[0,(raw.cog.p[1]-initial.cog.p[1])*groundScale,0])};
    function link(from,to,a,b){
      const fallback=sub(rest[to],rest[from]);
      pose[to]=add(pose[from],scale(unit(sub(b,a),unit(fallback)),norm(fallback)));
    }
    link('pelvis','neck',raw.hips.p,raw.neck.p);
    link('neck','crown',raw.neck.p,raw.crown.p);
    for(const s of handed){
      const k=raw[s];
      pose['shoulder'+s]=add(pose.neck,rotate(raw.chest.q,sub(rest['shoulder'+s],rest.neck)));
      link('shoulder'+s,'elbow'+s,k.arm.p,k.elbow.p);
      link('elbow'+s,'wrist'+s,k.elbow.p,k.wrist.p);
      pose['hip'+s]=add(pose.pelvis,rotate(raw.hips.q,sub(rest['hip'+s],rest.pelvis)));
      // Re-solve the shorter target leg to keep the ankle on the source IK
      // trajectory after horizontal root motion has been removed.
      const kneeKey='knee'+s,ankle='ankle'+s,hip='hip'+s;
      const l1=norm(sub(rest[kneeKey],rest[hip])),l2=norm(sub(rest[ankle],rest[kneeKey]));
      const footPosition=add(pose[hip],scale(sub(k.foot,k.hip.p),(l1+l2)/legLength));
      const leg=targetKnee(pose[hip],add(pose[hip],scale(sub(k.knee,k.hip.p),.65)),footPosition,footPosition,
        rotate(raw.hips.q,[0,0,1]),l1,l2);
      pose[kneeKey]=leg.knee;pose[ankle]=leg.foot;
    }
    return pose;
  }
  function sampleFace(seconds){
    const t=frameAt(seconds),common=boneAt(bothEyes,t).q;
    const blink=Math.max(morphAt(blinkKeys[0],t),.8*morphAt(blinkKeys[1],t));
    const eyes=Object.fromEntries(handed.map(s=>{
      const q=product(common,boneAt(limbs[s].eye,t).q),dir=rotate(q,[0,0,1]),gain=Math.sin(rad(24));
      return [s,{x:clamp(dir[0]/gain,-1,1),y:clamp(dir[1]/gain,-1,1),
        blink:Math.max(blink,...winks[s].map(k=>morphAt(k,t)))}];
    }));
    const vowels=Object.fromEntries(Object.entries(vowelKeys).map(([k,track])=>[k,morphAt(track,t)]));
    return {eyes,vowels,mouth:clamp(Object.values(vowels).reduce((total,w)=>total+w,0))};
  }
  return {kind:'vmd',model,frames:maxFrame+1,duration:(maxFrame+1)/fps,boneKeys,morphKeys,channels,sample,sampleFace};
}
