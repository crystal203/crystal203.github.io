// Oak.FieldObjectSpec initializes this full-size box with the pivot [.5, 0, .5].
export const characterSize = Object.freeze([.5, .75, .4]);

export function boundsDistance(first, second) {
 return Math.hypot(
  Math.max(0, Math.abs(first[0] - second[0]) - characterSize[0]),
  Math.max(0, Math.abs(first[1] - second[1]) - characterSize[1]),
  Math.max(0, Math.abs(first[2] - second[2]) - characterSize[2]),
 );
}

export function pointToCharacterXZ(point,position){
 return Math.hypot(Math.max(0,Math.abs(point[0]-position[0])-characterSize[0]/2),
  Math.max(0,Math.abs(point[2]-position[2])-characterSize[2]/2));
}

function contact(start, motion, center, extents=characterSize, axisStep=2) {
 let entry = -Infinity;
 let exit = Infinity;
 for (let k = 0; k <= 2; k += axisStep) {
  const low = center[k] - extents[k];
  const high = center[k] + extents[k];
  if (Math.abs(motion[k]) < 1e-8) {
   if (start[k] <= low + 1e-7 || start[k] >= high - 1e-7) return null;
   continue;
  }
  const near = ((motion[k] > 0 ? low : high) - start[k]) / motion[k];
  const far = ((motion[k] > 0 ? high : low) - start[k]) / motion[k];
  entry = Math.max(entry, near);
  exit = Math.min(exit, far);
 }
 if (exit <= 1e-8 || entry >= exit || entry > 1) return null;
 if (entry < 0) {
  // IsXZEscape compares the overlap area before and immediately after movement.
  const dx=start[0]-center[0],dz=start[2]-center[2],length=Math.hypot(motion[0],motion[2]);
  const overlap=(x,z)=>Math.max(0,extents[0]-Math.abs(x))*Math.max(0,extents[2]-Math.abs(z));
  if(overlap(dx+motion[0]*.0001/length,dz+motion[2]*.0001/length)<overlap(dx,dz))return null;
 }
 return {time: Math.max(0, entry)};
}

function blocksCharacter(unit,other) {
 return unit!==other&&unit.team!==other.team&&other.hp>0&&!unit.action?.passCharacterCollision&&
  Math.abs(unit.position[1]-other.position[1])<characterSize[1];
}

function firstMovementContact(unit,motion,units,bounds){
 const position = unit.position;
 let hit = null;
 for (const wall of bounds.walls || []) {
  const next = contact(position, motion, wall.center, wall.extents);
  if (next && (!hit || next.time < hit.time)) hit = {time:next.time,center:wall.center,extents:wall.extents};
 }
 for (const other of units) {
  // This mode creates Player0 and Enemy0. The default masks allow same-side passage.
  if (!blocksCharacter(unit,other)) continue;
  const next = contact(position, motion, other.position);
  if (next && (!hit || next.time < hit.time)) hit = {time:next.time,center:other.position,extents:characterSize,unit:other};
 }
 return hit;
}

function axisOverlap(axis,position,hit){
 const combined=hit.extents[axis],width=characterSize[axis];
 return Math.max(0,Math.min(width,combined*2-width,combined-Math.abs(position[axis]-hit.center[axis])));
}

function sweep(unit,destination,units,bounds,slide=false,collision){
 const [x,y,z]=unit.position;
 const goalX=Math.max(bounds.minX, Math.min(bounds.maxX, destination[0]));
 const goalZ=Math.max(bounds.minZ, Math.min(bounds.maxZ, destination[2]));
 const dx=goalX-x,dz=goalZ-z;
 if(dx===0&&dz===0)return [x,y,z];
 const hit=firstMovementContact(unit,[dx,0,dz],units,bounds);
 if(!hit)return [goalX,y,goalZ];
 if(collision)collision.hit=hit;
 const fraction=Math.max(0,hit.time-1e-6);
 const at=[x+dx*fraction,y,z+dz*fraction];
 if(!slide||Math.abs(dx)<1e-8||Math.abs(dz)<1e-8)return at;
 // AtomicMoveEvent.AfterCrash=2 keeps one component after diagonal contact.
 // Discard the component along the shallower overlap and sweep the leftover component again.
 const overlapX=axisOverlap(0,at,hit);
 const overlapZ=axisOverlap(2,at,hit);
 const remainder=1-hit.time;
 const slideTo=overlapX<overlapZ?[at[0],y,at[2]+dz*remainder]:[at[0]+dx*remainder,y,at[2]];
 return sweep({...unit,position:at},slideTo,units,bounds);
}

export function moveCharacter(unit,destination,units,bounds) {
 return sweep(unit,destination,units,bounds);
}

export function moveFollowingCharacter(unit,destination,units,bounds,collision) {
 return sweep(unit,destination,units,bounds,true,collision);
}

export function steerAroundContact(unit,target,drive,units,bounds){
 const start=unit.position;
 const hit=firstMovementContact(unit,drive,units,bounds);
 if(!hit||hit.unit===target)return drive;
 const stopper=hit.center;
 // GetAvoidDirection normalizes the vector from the obstacle toward the probe endpoint.
 const x=start[0]+drive[0]-stopper[0],z=start[2]+drive[2]-stopper[2];
 const distance=Math.hypot(x,z);
 if(distance<1e-5)return drive;
 const dx=drive[0]+.5*x/distance,dz=drive[2]+.5*z/distance;
 const length=Math.hypot(dx,dz);
 if(length<1e-5)return [0,0,0];
 return [dx/length,0,dz/length];
}

// OakPathFinder visits the adjacent tiles in right, left, forward, back order.
const tileDirections=[[1,0],[-1,0],[0,1],[0,-1]];
const distanceXZ=(a,b)=>Math.hypot(a[0]-b[0],a[2]-b[2]);
const fleeDirections=Array.from({length:12},(_,i)=>[Math.cos(i*Math.PI/6),0,Math.sin(i*Math.PI/6)]);

export function advanceShortDash(unit,dash,step,units,bounds,collision={}){
 const from=unit.position;
 dash.startPosition??=from;
 const [dx,,dz]=dash.direction;
 const requested=[from[0]+dx*step,from[1],from[2]+dz*step];
 const position=sweep(unit,requested,units,bounds,false,collision);
 if(distanceXZ(requested,position)<1e-5)return position;
 // ShortDashState stops on a second crash. On the first crash the Slide option
 // can switch to one cardinal direction, with reduced speed for the rest of the dash.
 if(dash.slide===false||dash.deflected||Math.abs(dx)<1e-5||Math.abs(dz)<1e-5){
  dash.distance=0;
  return position;
 }
 const blocker=collision.hit;
 if(!blocker){
  dash.distance=0;
  return position;
 }
 // ShortDashState compares both rays against the object that caused this crash.
 const gapX=from[0]-blocker.center[0],gapZ=from[2]-blocker.center[2];
 const limitX=blocker.extents[0]-characterSize[0]*.0005;
 const limitZ=blocker.extents[2]-characterSize[2]*.0005;
 const signX=Math.sign(dx),signZ=Math.sign(dz);
 const x=axisRayDistance(gapX,gapZ,limitX,limitZ,signX);
 const z=axisRayDistance(gapZ,gapX,limitZ,limitX,signZ);
 dash.direction=x>=z?[signX,0,0]:[0,0,signZ];
 dash.distance/=distanceXZ(dash.startPosition,position)<.15?14:3;
 dash.deflected=true;
 return position;
}

function axisRayDistance(along,across,alongExtent,acrossExtent,sign){
 if(Math.abs(across)>acrossExtent||along*sign>alongExtent)return Infinity;
 return Math.max(0,-along*sign-alongExtent);
}

export function hasClearMovement(unit,start,end,units,bounds){
 const walker=start===unit.position?unit:{team:unit.team,action:unit.action,position:start};
 const position=moveCharacter(walker,end,units,bounds);
 return distanceXZ(position,end)<1e-4;
}

function lineAvoidsRisk(from,to,riskAt){
 const dx=to[0]-from[0],dz=to[2]-from[2];
 let x=Math.round(from[0]),z=Math.round(from[2]);
 const endX=Math.round(to[0]),endZ=Math.round(to[2]);
 const stepX=Math.sign(dx),stepZ=Math.sign(dz);
 const advanceX=dx?1/Math.abs(dx):Infinity,advanceZ=dz?1/Math.abs(dz):Infinity;
 let nextX=dx?(x+stepX*.5-from[0])/dx:Infinity;
 let nextZ=dz?(z+stepZ*.5-from[2])/dz:Infinity;
 while(x!==endX||z!==endZ){
  const moveX=x!==endX&&(z===endZ||nextX<=nextZ);
  const moveZ=z!==endZ&&(x===endX||nextZ<=nextX);
  if(moveX){x+=stepX;nextX+=advanceX;}
  if(moveZ){z+=stepZ;nextZ+=advanceZ;}
  // IsLineSegmentOnRisk compares each tile with Constants.DefaultRiskPerEachAttack.
  if(riskAt([x,0,z])>=100)return false;
 }
 return true;
}

export function findApproachPath(unit,target,range,bounds,riskAt,checkAim,distanceToTarget=position=>boundsDistance(position,target.position)){
 const origin=unit.position;
 const canAim=checkAim??(()=>true);
 const gap=position=>Math.max(0,distanceToTarget(position)-range);
 const clear=(from,to)=>hasClearMovement(unit,from,to,[],bounds);
 const shortcut=(from,to)=>clear(from,to)&&lineAvoidsRisk(from,to,riskAt);
 // FindPath first tries the continuous line to the target before queuing a tile search.
 // Moving characters are handled by the follow probe and the real movement sweep.
 const goal=target.position;
 if(shortcut(origin,goal)){
  if(canAim(origin))return [goal.slice()];
  // A direct firing route is usable if the shot is clear from its endpoint.
  const pointAt=ratio=>origin.map((n,i)=>n+(goal[i]-n)*ratio);
  let outside=0,inside=1;
  for(let i=0;i<18;i++){
   const ratio=(outside+inside)/2;
   if(gap(pointAt(ratio))>0)outside=ratio;
   else inside=ratio;
  }
  const firingPoint=pointAt(inside);
  if(canAim(firingPoint))return [firingPoint];
 }
 const open=[],seen=new Map(),startX=Math.round(origin[0]),startZ=Math.round(origin[2]);
 const root={position:origin,previous:null,cost:0};
 const add=(position,previous)=>{
  const id=`${position[0]},${position[2]}`;
  const cost=previous.cost+distanceXZ(position,previous.position)+riskAt(position);
  if(cost>=(seen.get(id)??Infinity)||!clear(previous.position,position))return;
  seen.set(id,cost);
  open.push({id,position,previous,cost,priority:cost+gap(position)});
 };
 for(const [dx,dz] of [[0,0],...tileDirections])add([startX+dx,0,startZ+dz],root);
 let best=root,bestGap=gap(origin);
 while(open.length){
  open.sort((a,b)=>a.priority-b.priority);
  const current=open.shift();
  if(current.cost!==seen.get(current.id))continue;
  const remaining=gap(current.position);
  if(remaining<1e-5&&canAim(current.position)){best=current;break;}
  if(remaining<bestGap){best=current;bestGap=remaining;}
  for(const [dx,dz] of tileDirections)add([current.position[0]+dx,0,current.position[2]+dz],current);
 }
 const route=[];
 for(let node=best;node.previous;node=node.previous)if(distanceXZ(node.position,origin)>1e-5)route.unshift(node.position);
 // The tile search checks straight segments again when it assembles its waypoints.
 const waypoints=[];
 for(let index=0,from=origin;index<route.length;){
  let next=route.length-1;
  while(next>index&&!shortcut(from,route[next]))next--;
  from=route[next];
  waypoints.push(from);
  index=next+1;
 }
 return waypoints;
}

export function selectFleeDirection(unit,target,probe,units,bounds){
 const [x,,z]=unit.position,dx=target.position[0]-x,dz=target.position[2]-z;
 const length=Math.hypot(dx,dz)||1;
 const lookahead=probe+5;
 let best=[0,0,0],bestScore=0;
 for(const direction of fleeDirections){
  const mx=direction[0]*lookahead,mz=direction[2]*lookahead;
  const hit=firstMovementContact(unit,[mx,0,mz],units,bounds);
  // The field probe extends beyond the required distance and scores the first blocker.
  const clear=hit?hit.time*lookahead:lookahead;
  if(clear<probe)continue;
  const toward=(dx*direction[0]+dz*direction[2])/length;
  // GetBestFleeDirection scores the collision-shortened ray and its angle from the target.
  const score=(1-toward)*clear;
  if(score>bestScore){best=direction;bestScore=score;}
 }
 return best;
}

export function projectileContact(start, end, targets, shape, walls, direction, seen) {
 const motion = end.map((value,axis)=>value-start[axis]);
 // Oak.Projectile.GetSize uses width/depth on the ground plane and a .25
 // vertical size. CreateBounds projects the directional rectangle onto X/Z.
 const sized=shape.HitBoxWidth>0&&shape.HitBoxHeight>0,p2w=shape.P2w??1;
 const width=direction?(sized?shape.HitBoxWidth*p2w:.1):(shape.HitBoxWidth??0);
 const depth=direction?(sized?shape.HitBoxHeight*p2w:.1):width;
 const length=direction&&shape.Directional?Math.hypot(direction[0],direction[2]):0;
 const x=length?(width*Math.abs(direction[2])+depth*Math.abs(direction[0]))/length:width;
 const z=length?(width*Math.abs(direction[0])+depth*Math.abs(direction[2]))/length:depth;
 let earliest = null;
 for (const wall of walls || []) {
  if(seen?.has(wall))continue;
  const extents=[wall.extents[0]+(x-characterSize[0])/2,0,wall.extents[2]+(z-characterSize[2])/2];
  const hit=contact(start,motion,wall.center,extents);
  if (hit&&(!earliest||hit.time<earliest.time)) earliest={time:hit.time,target:null,wall};
 }
 const extents=[(characterSize[0]+x)/2,(characterSize[1]+(direction ? .25 : 0))/2,(characterSize[2]+z)/2];
 for (const target of targets) {
  if (!target.position||target.absent||target.hp<=0||seen?.has(target.id))continue;
  const [tx,ty,tz]=target.position;
  const hit=contact(start,motion,[tx,ty+characterSize[1]/2,tz],extents,1);
  if(hit&&(!earliest||hit.time<earliest.time))earliest={time:hit.time,target};
 }
 return earliest;
}

export function sweepProjectile(start,end,targets,walls,spec,direction,seen,onContact){
 const type=(spec.PenetrateType??'None').toLowerCase();
 while(true){
  const hit=projectileContact(start,end,targets,spec,walls,direction,seen);
  if(!hit)return null;
  const point=start.map((value,axis)=>value+(end[axis]-value)*hit.time);
  seen.add(hit.target?.id??hit.wall);
  const stop=onContact(hit.target,point,hit.time);
  const pierces=type==='all'||type==='enemy'&&!!hit.target;
  if(!pierces&&stop)return {point,target:hit.target,time:hit.time};
  // The default branch returns the callback result immediately. Custom,
  // Enemy and All can inspect further candidates in the same update.
  if(!pierces&&type!=='custom')return null;
 }
}

export function overlapsArea(position,center,{direction=[1,0,0],radius,angle,length,width,fromCenter=false}){
 const x=position[0]-center[0],z=position[2]-center[2];
 if(radius!=null){
  const sideX=characterSize[0]/2,sideZ=characterSize[2]/2;
  if(pointToCharacterXZ(center,position)>radius)return false;
  if(angle==null||angle>=360)return true;
  const [dx,,dz]=direction;
  const half=angle*Math.PI/360,sine=Math.sin(half),cosine=Math.cos(half);
  const along=x*dx+z*dz,across=x*dz-z*dx;
  const intersectsSide=sign=>sign*across*cosine-along*sine<=
   Math.abs(sign*dz*cosine-dx*sine)*sideX+Math.abs(sign*dx*cosine+dz*sine)*sideZ;
  return intersectsSide(1)&&intersectsSide(-1);
 }
 const [dx,,dz]=direction,sideX=characterSize[0]/2,sideZ=characterSize[2]/2;
 const along=x*dx+z*dz,across=x*dz-z*dx;
 const alongPad=Math.abs(dx)*sideX+Math.abs(dz)*sideZ,acrossPad=Math.abs(dz)*sideX+Math.abs(dx)*sideZ;
 const halfLength=length/2;
 const centerOffset=fromCenter?halfLength:0;
 const cx=x-dx*centerOffset,cz=z-dz*centerOffset;
 return Math.abs(along-centerOffset)<=halfLength+alongPad&&Math.abs(across)<=width/2+acrossPad&&
  Math.abs(cx)<=sideX+Math.abs(dx)*halfLength+Math.abs(dz)*width/2&&
  Math.abs(cz)<=sideZ+Math.abs(dz)*halfLength+Math.abs(dx)*width/2;
}

export function overlapsGraphArea(position,center,shape,direction,size){
 const {type,Radius:radius=2,Height:height=0,InnerRadius:hole=0,Angle:angle=360}=shape;
 const bottom=position[1],top=bottom+characterSize[1];
 const vertical=type==='RotatableCube'?size[1]:height;
 const middle=shape.IsCenterToBottom?center[1]+vertical/2:center[1];
 if(type==='Sphere')return Math.hypot(pointToCharacterXZ(center,position),Math.max(0,bottom-center[1],center[1]-top))<=radius;
 if(bottom>middle+vertical/2||top<middle-vertical/2)return false;
 if(type==='RotatableCube')return overlapsArea(position,center,{direction,length:size[0],width:size[2],fromCenter:shape.IsCenterToSide});
 const dx=position[0]-center[0],dz=position[2]-center[2];
 if(pointToCharacterXZ(center,position)>radius||hole>0&&Math.hypot(dx,dz)<hole)return false;
 if(type!=='Pie'||angle>=360)return true;

 const halfX=characterSize[0]/2,halfZ=characterSize[2]/2,halfAngle=angle*Math.PI/360;
 const cosine=Math.cos(halfAngle),sine=Math.sin(halfAngle),[forwardX,,forwardZ]=direction;
 const facingLength=Math.hypot(forwardX,forwardZ);
 if(!facingLength)return false;
 const fx=forwardX/facingLength,fz=forwardZ/facingLength;
 const contains=(x,z)=>{
  const gap=Math.hypot(x,z);
  return gap<=radius&&(fx*x+fz*z)>=gap*cosine-1e-9;
 };
 const nearX=Math.sign(dx)*Math.max(0,Math.abs(dx)-halfX);
 const nearZ=Math.sign(dz)*Math.max(0,Math.abs(dz)-halfZ);
 if(contains(nearX,nearZ))return true;
 for(const x of [dx-halfX,dx+halfX])for(const z of [dz-halfZ,dz+halfZ])if(contains(x,z))return true;
 for(const sign of [-1,1]){
  const ray=[(fx*cosine-fz*sine*sign)*radius,0,(fz*cosine+fx*sine*sign)*radius];
  if(contact(center,ray,position,[halfX,0,halfZ]))return true;
 }
 return false;
}

export function readArenaWalls(arrays) {
 const walls = [];
 for (const name of ['mergedWalls', 'nonUnitSizedWalls']) {
  const {raw, count} = arrays[name];
  const bytes = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  for (let index = 0; index < count; index++) {
   const at = index * 12;
   const x = bytes.getInt16(at, true), z = bytes.getInt16(at + 2, true);
   const y = bytes.getInt16(at + 4, true), type = bytes.getUint8(at + 6);
   if (type !== 1 || y !== 0) continue;
   const width = bytes.getInt16(at + 8, true), depth = bytes.getInt16(at + 10, true);
   walls.push({center:[x + width/2 - .5, 0, z + depth/2 - .5],
    extents:[(width + characterSize[0])/2, 0, (depth + characterSize[2])/2]});
  }
 }
 return walls;
}
