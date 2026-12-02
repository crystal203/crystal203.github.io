import {hasClearMovement} from './movement.js';

const key=(x,z)=>`${x},${z}`;
const neighbors=[[1,0],[0,1],[-1,0],[0,-1]];
const distanceRisk=10;
export const riskPerAttack=100;

export function gridCoordinate(value){
 const coordinate=Math.fround(value),rounded=Math.round(coordinate);
 return rounded%2!==0&&coordinate===rounded-.5?rounded-1:rounded;
}

export class BattleRiskMap {
 constructor(){this.ranges=new Map();this.attack=[new Map(),new Map()];this.positions=new Map();}

 update(sender,id,grids,value){
  this.remove(sender,id);
  const tiles=new Set(grids.map(([x,z])=>key(x,z)));
  this.ranges.set(`${sender.id}:${id}`,{sender,id,tiles,value});
  this.add(sender.team,tiles,value);
 }

 remove(sender,id){
  const rangeKey=`${sender.id}:${id}`,range=this.ranges.get(rangeKey);
  if(!range)return;
  this.add(sender.team,range.tiles,-range.value);
  this.ranges.delete(rangeKey);
 }

 add(team,tiles,value){
  const map=this.attack[1-team];
  for(const tile of tiles){
   const sum=(map.get(tile)??0)+value;
   if(sum)map.set(tile,sum);else map.delete(tile);
  }
 }

 updatePositions(units){
  for(const unit of units){
   if(unit.hp<=0){this.positions.delete(unit.id);continue;}
   const [x,,z]=unit.position,tx=gridCoordinate(x),tz=gridCoordinate(z),prior=this.positions.get(unit.id);
   if(!prior||prior.tx!==tx||prior.tz!==tz)this.positions.set(unit.id,{x,z,tx,tz,team:unit.team});
  }
 }

 riskAt(team,[x,,z],attackOnly=true){
  const tx=gridCoordinate(x),tz=gridCoordinate(z);
  let risk=this.attack[team].get(key(tx,tz))??0;
  if(attackOnly)return risk;
  for(const enemy of this.positions.values())if(enemy.team!==team&&Math.abs(enemy.tx-tx)<=5&&Math.abs(enemy.tz-tz)<=5){
   risk+=50/Math.max((enemy.x-tx)**2+(enemy.z-tz)**2,.1);
  }
  return risk;
 }

 nextPosition(unit,bounds,depth,satisfy,rng){
  const [x,y,z]=unit.position,origin=[gridCoordinate(x),y,gridCoordinate(z)];
  const order=neighbors.slice();
  if(rng)for(let i=0;i<order.length-1;i++){
   const j=i+rng.nextUint()%(order.length-i);
   [order[i],order[j]]=[order[j],order[i]];
  }
  const open=[{position:origin,depth:0}],visited=new Set([key(origin[0],origin[2])]);
  let best=null,bestRisk=this.riskAt(unit.team,unit.position);
  // SearchNextPositionFor scores each destination with its parent's breadth-first depth.
  for(let i=0;i<open.length&&bestRisk>satisfy;i++){
   const node=open[i];
   if(node.depth>=depth)continue;
   for(const [dx,dz] of order){
    const next=[node.position[0]+dx,y,node.position[2]+dz],id=key(next[0],next[2]);
    if(visited.has(id))continue;
    const from=node.depth===0?unit.position:node.position;
    if(!hasClearMovement(unit,from,next,[],bounds))continue;
    visited.add(id);
    const score=this.riskAt(unit.team,next)+distanceRisk*node.depth;
    if(score<bestRisk){best=next;bestRisk=score;}
    open.push({position:next,depth:node.depth+1});
   }
  }
  return best;
 }
}
