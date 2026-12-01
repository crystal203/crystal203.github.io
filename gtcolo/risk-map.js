import {moveCharacter} from './movement.js';

const key=(x,z)=>`${x},${z}`;
const neighbors=[[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]];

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
   const [x,,z]=unit.position,tx=Math.round(x),tz=Math.round(z),prior=this.positions.get(unit.id);
   if(!prior||prior.tx!==tx||prior.tz!==tz)this.positions.set(unit.id,{x,z,tx,tz,team:unit.team});
  }
 }

 riskAt(team,[x,,z],attackOnly=true){
  const tx=Math.round(x),tz=Math.round(z);
  let risk=this.attack[team].get(key(tx,tz))??0;
  if(attackOnly)return risk;
  for(const enemy of this.positions.values())if(enemy.team!==team&&Math.abs(enemy.tx-tx)<=5&&Math.abs(enemy.tz-tz)<=5){
   risk+=50/Math.max((enemy.x-tx)**2+(enemy.z-tz)**2,.1);
  }
  return risk;
 }

 nextPosition(unit,units,bounds,depth,satisfy){
  const [x,,z]=unit.position,origin=[Math.round(x),0,Math.round(z)];
  const open=[{position:origin,first:null,depth:0,cost:0}],visited=new Map([[key(origin[0],origin[2]),0]]);
  let best=null,bestRisk=this.riskAt(unit.team,unit.position);
  while(open.length){
   open.sort((a,b)=>a.cost-b.cost);
   const node=open.shift(),risk=this.riskAt(unit.team,node.position);
   if(node.first&&risk<bestRisk){best=node.first;bestRisk=risk;if(risk<=satisfy)break;}
   if(node.depth>=depth)continue;
   for(const [dx,dz] of neighbors){
    const next=[node.position[0]+dx,0,node.position[2]+dz],id=key(next[0],next[2]);
    const cost=node.cost+Math.hypot(dx,dz)+this.riskAt(unit.team,next);
    if(cost>=(visited.get(id)??Infinity))continue;
    const from=node.first?node.position:unit.position;
    const body={position:from,team:unit.team};
    const possible=moveCharacter(body,next,units.filter(other=>other!==unit),bounds);
    if(Math.hypot(possible[0]-next[0],possible[2]-next[2])>1e-4)continue;
    visited.set(id,cost);
    open.push({position:next,first:node.first??next,depth:node.depth+1,cost});
   }
  }
  return best;
 }
}
