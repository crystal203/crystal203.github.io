import {mix, rest, sub, norm, yawPoint, rad} from './motion.mjs';

const endpoints={'[base]body':['pelvis','neck'],'[base]head':['neck','crown']};
for(const s of ['L','R']) {
  endpoints['[base]arm'+s]=['shoulder'+s,'elbow'+s];
  endpoints['[base]elbow'+s]=['elbow'+s,'wrist'+s];
  endpoints['[base]leg'+s]=['hip'+s,'ankle'+s];
}
function swap(name, mirrored) {
  if (!mirrored) return name;
  return name.replace(/[LR]$/, c=>c==='L'?'R':'L');
}
const origin=b=>[b.worldX,b.worldY];
const tip=b=>[b.worldX+b.a*b.data.length,b.worldY+b.c*b.data.length];
// Parent-first order lets a child's motion inherit its parent's scaled displacement.
const parents={neck:'pelvis',crown:'neck'};
for(const side of ['L','R']){
  for(const [k,parent] of [['shoulder','neck'],['elbow','shoulder'],['wrist','elbow'],['hip','pelvis'],['knee','hip'],['ankle','knee']]){
    parents[k+side]=['neck','pelvis'].includes(parent)?parent:parent+side;
  }
}
export function makeRig(spine,data,view,mirrored=false,skin='hana_5',fromLibrary=false) {
  const skeleton=new spine.Skeleton(data);
  skeleton.scaleX=mirrored?-1:1;
  skeleton.setSkinByName(skin);skeleton.setToSetupPose();skeleton.updateWorldTransform();
  const binds=[],joints={}, drivers=new Map();
  for(const b of skeleton.bones){
    binds.push({x:b.worldX,y:b.worldY,a:b.a,b:b.b,c:b.c,d:b.d});
    const pair=endpoints[b.data.name];
    if(!pair)continue;
    const [start,end]=pair.map(k=>swap(k,mirrored));
    joints[start]=origin(b);
    if(end==='crown'||end.startsWith('ankle'))joints[end]=tip(b);
    if(end.startsWith('wrist')) {
      const hand=skeleton.bones.find(child=>child.parent===b&&child.data.name.startsWith('[base]weapon'));
      joints[end]=hand?origin(hand):tip(b);
    }
    drivers.set(b,[start,end]);
  }
  for(const [bone,pair] of Object.entries(endpoints)){
    if(!skeleton.findBone(bone)||pair.some(k=>!joints[k]))throw Error(skin+' / '+view+' 缺少人体骨 '+bone);
  }
  for(const s of ['L','R']) joints['knee'+s]=joints['hip'+s].map((v,i)=>mix(v,joints['ankle'+s][i],.5));
  const parts=new Map();
  const excluded=[];
  for(const [index,slot] of skeleton.drawOrder.entries()){
    const a=slot.attachment;
    if(!a||slot.color.a===0||a.color?.a===0||slot.bone.active===false)continue;
    if(fromLibrary&&a instanceof spine.MeshAttachment){excluded.push({slot:slot.data.name,reason:'蒙皮网格'});continue;}
    // setSkinByName + setToSetupPose already resolve selected and inherited
    // regions. A low-tier skin can use a higher-tier face in the default skin.
    let parent=slot.bone;
    while(parent&&!drivers.has(parent))parent=parent.parent;
    const owned=a.path?.startsWith(skin+'/')||(fromLibrary&&(skin==='default'||parent||
      a.path?.split('/').includes(view)||skeleton.skin?.getAttachment(slot.data.index,slot.data.attachmentName)===a));
    if(!(a instanceof spine.RegionAttachment)||!owned){
      excluded.push({slot:slot.data.name,reason:a instanceof spine.RegionAttachment?'皮肤路径以外':'非 region 附件'});continue;
    }
    let key=slot.data.name;
    // Directional animation slots can carry the main head or idle face.
    // Use the atlas path to distinguish them from extra animation faces.
    const directional=/^(front|side|back)_(\[base\](?:head|face))$/.exec(key);
    if(directional){
      const [,direction,base]=directional,original=skeleton.findSlot(base);
      const region=base==='[base]face'?('/'+a.path).includes('/'+direction+'/face/'):
        a.path?.endsWith(direction+'/'+base);
      if(region&&(!original?.attachment||!original.color.a||!original.attachment.color?.a))key=base;
    }
    if(skin==='hana_5'&&key==='helm')key='helmR';
    // Mirror the body labels on the synthetic left view. Decorative names
    // denote authored pieces, including a unique helmet, and keep their IDs.
    if(skin==='hana_5'&&/^\[base\](arm|elbow|leg)/.test(key))key=swap(key,mirrored);
    const verts=new Float32Array(8);a.computeWorldVertices(slot.bone,verts,0,2);
    // Across views UVs may be packed rotated or a setup bone may be reflected.
    // Keep one corner correspondence in character space through the whole clip.
    const left=[0,1,2,3].sort((i,j)=>verts[2*i]-verts[2*j]).slice(0,2);
    const right=[0,1,2,3].filter(i=>!left.includes(i));
    const highFirst=(i,j)=>verts[2*j+1]-verts[2*i+1];
    left.sort(highFirst);right.sort(highFirst);
    parts.set(key,{key,slot,a,verts,setup:verts.slice(),driver:drivers.get(parent),
      corners:[left[0],right[0],left[1]],rank:index/(skeleton.drawOrder.length-1)});
  }
  const proportions={};
  for(const [child,parent] of Object.entries(parents)){
    const length=Math.hypot(...sub(joints[child],joints[parent]));
    const ratio=length/norm(sub(rest[child],rest[parent]));
    proportions[child]=Math.abs(1-ratio)<.003?1:ratio; // Native Spine rotations round canonical bind lengths slightly.
  }
  return {skeleton,skin,view,mirrored,binds,joints,drivers,parts,excluded,proportions};
}
export const defaultSideAngle=45;
export function motionOrder(part,depths){
  if(!part.driver||!/^\[base\](arm|elbow|leg)[LR]$/.test(part.key))return 0;
  const [from,to]=part.driver;
  const z=(depths[from]+depths[to])*.5-depths.pelvis;
  return Math.sign(z)*Math.max(0,Math.abs(z)-.65)*.082;
}
export function anchors(sideAngle=defaultSideAngle) {
  if(!Number.isFinite(sideAngle)||sideAngle<=0||sideAngle>=90)throw Error('侧前方标定应在正面与正侧面之间');
  return [0,sideAngle,180,360-sideAngle,360];
}
export function solve(rigs, degrees, pose, sideAngle=defaultSideAngle) {
  const lateral=sub(pose.shoulderL,pose.shoulderR);
  const heading=Math.atan2(-lateral[2],lateral[0]);
  const camera=rad(degrees), yaw=((degrees+heading*180/Math.PI)%360+360)%360;
  const angles=anchors(sideAngle);
  const sector=angles.findIndex(edge=>edge>yaw)-1;
  const span=angles[sector+1]-angles[sector], fraction=(yaw-angles[sector])/span;
  const w=fraction*fraction*(3-2*fraction);
  const a=rigs[sector], b=rigs[(sector+1)%4], points={}, depths={};
  const offsets={},gains=rigs[0].proportions;
  const displacement=k=>sub(yawPoint(pose[k],camera),yawPoint(rest[k],camera+heading));
  const raw={pelvis:displacement('pelvis')};
  offsets.pelvis=raw.pelvis.map(v=>v*gains.neck);
  for(const [child,parent] of Object.entries(parents)){
    raw[child]=displacement(child);
    offsets[child]=raw[child].map((v,i)=>offsets[parent][i]+(v-raw[parent][i])*gains[child]);
  }
  for(const [name,delta] of Object.entries(offsets)) {
    // Recover a horizontal orbit from the authored landmarks. A smooth residual
    // interpolant preserves the hand-adjusted offsets at all four samples.
    const [fx,rx,bx,lx]=rigs.map(r=>r.joints[name][0]);
    const bias=(fx+bx)/2, lateral=(fx-bx)/2, depth=(rx-lx)/(2*Math.sin(rad(sideAngle)));
    const orbit=deg=>bias+lateral*Math.cos(rad(deg))+depth*Math.sin(rad(deg));
    const residual=mix(a.joints[name][0]-orbit(angles[sector]),b.joints[name][0]-orbit(angles[sector+1]),w);
    points[name]=[orbit(yaw)+residual+delta[0],
      mix(a.joints[name][1],b.joints[name][1],w)+delta[1]];
    depths[name]=delta[2];
  }
  return {rigs,a,b,w,yaw,sector,span,fraction,sideAngle,points,depths};
}
export function drive(rig,points) {
  const inherited=new Map();
  for(const [i,b] of rig.skeleton.bones.entries()){
    const pair=rig.drivers.get(b);
    let transform=inherited.get(b.parent);
    if(pair) {
      const [start,end]=pair, p=rig.joints[start], q=rig.joints[end];
      const src=sub(q,p), dst=sub(points[end],points[start]), len=norm(src);
      // Longitudinal foreshortening, independent of transverse pixel thickness.
      const length=norm(dst), ux=src[0]/len, uy=src[1]/len;
      const dx=length>1e-5?dst[0]/length:ux, dy=length>1e-5?dst[1]/length:uy;
      const along=length/len;
      const a=dx*along*ux+dy*uy, c=dy*along*ux-dx*uy;
      const h=dx*along*uy-dy*ux, d=dy*along*uy+dx*ux;
      transform={a,b:h,c,d,x:points[start][0]-a*p[0]-h*p[1],y:points[start][1]-c*p[0]-d*p[1]};
    }
    inherited.set(b,transform);
    if(!transform)continue;
    const m=transform, n=rig.binds[i];
    b.worldX=m.a*n.x+m.b*n.y+m.x;b.worldY=m.c*n.x+m.d*n.y+m.y;
    b.a=m.a*n.a+m.b*n.c;b.b=m.a*n.b+m.b*n.d;
    b.c=m.c*n.a+m.d*n.c;b.d=m.c*n.b+m.d*n.d;
  }
  for(const p of rig.parts.values())p.a.computeWorldVertices(p.slot.bone,p.verts,0,2);
}
