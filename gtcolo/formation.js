export const formationRows = 5;
export const formationColumns = 4;
export const bethDarkBallOptionId=20360368;
export function formationHeroOptions(member){
 return member.key==='invaderknight'&&member.bethDarkBall===false?{bethDarkBall:false}:{};
}
const gridSize=formationRows*formationColumns;
const mirroredCell=cell=>cell-cell%formationColumns+(formationColumns-1-cell%formationColumns);

export function readFormationGrid(map) {
 const layer=map.layers.find(row=>row.name==='markers');
 const grids=[Array(gridSize).fill(null),Array(gridSize).fill(null)];
 for(const event of layer?.events??[]){
  const match=/^(my|other)_([1-9]\d*)$/.exec(event.name);
  if(!match)continue;
  const team=match[1]==='my'?0:1;
  const cell=Number(match[2])-1;
  if(cell>=gridSize)continue;
  const marker=event.properties?.find(row=>row.component==='Tilemaps.Marker')?.value;
  const bytes=marker?.raw;
  if(marker?.version!==1||bytes?.byteLength!==12||grids[team][cell])throw Error(`无效站位标记 ${event.name}`);
  const direction=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength).getInt32(4,true);
  const facing={2:'right',8:'left'}[direction];
  if(!facing)throw Error(`无效站位朝向 ${event.name}`);
  grids[team][cell]={position:event.position.slice(),facing};
 }
 if(grids.some(grid=>grid.includes(null))||
  new Set(grids.flat().map(marker=>marker.position.join(','))).size!==2*gridSize)throw Error('竞技场需要 40 个不同的原生站位标记');
 return grids;
}

export function initialFormation(heroes, grids, saved) {
 const initialCells = [7, 15, 5, 13];
 const defaults=heroes.slice(0,4).map((hero,i)=>({key:hero.key,index:i}));
 const keys=new Set(heroes.map(hero=>hero.key));
 return grids.flatMap((grid,team)=>{
  const party=saved?.[team];
  const valid=Array.isArray(party)&&party.length===4&&party.every(p=>keys.has(p?.key)&&Number.isInteger(p.cell)&&grid[p.cell])&&
   new Set(party.map(p=>p.key)).size===4&&new Set(party.map(p=>p.cell)).size===4;
  const members=valid?party:defaults.map(({key,index})=>({key,cell:initialCells[index]}));
  return members.map((member,index)=>{
   const {key,cell}=member;
   return {key,team,leader:index===0,cell,position:grid[cell].position.slice(),facing:grid[cell].facing,...formationHeroOptions(member)};
  });
 });
}

export function loadFormation(){
 try{
  const saved=localStorage.getItem('gtcolo.formation.v2');
  if(saved!==null)return JSON.parse(saved);
  const legacy=JSON.parse(localStorage.getItem('gtcolo.formation.v1'));
  if(!Array.isArray(legacy))return null;
  return legacy.map((party,team)=>!team||!Array.isArray(party)?party:party.map(member=>{
   const cell=member?.cell;
   return Number.isInteger(cell)&&cell>=0&&cell<gridSize?{...member,cell:mirroredCell(cell)}:member;
  }));
 }catch{return null;}
}

export function saveFormation(placements){
 try{
  const teams=[0,1].map(team=>placements.filter(p=>p.team===team).map(p=>({key:p.key,cell:p.cell,...formationHeroOptions(p)})));
  localStorage.setItem('gtcolo.formation.v2',JSON.stringify(teams));
 }catch{}
}

export function reorderFormation(placements, index, offset) {
 const next = index + offset;
 if (!placements[index] || placements[next]?.team !== placements[index].team) return index;
 [placements[index], placements[next]] = [placements[next], placements[index]];
 for (let i = 0; i < placements.length; i++) {
  placements[i].leader = placements[i - 1]?.team !== placements[i].team;
 }
 return next;
}

export function formationCellAt(grid, point) {
 let best = -1;
 let distance = Infinity;
 for (const [index, {position}] of grid.entries()) {
  const x=point[0]-position[0],z=point[2]-position[2];
  if(Math.abs(x)>.5||Math.abs(z)>.5)continue;
  const candidate = x*x+z*z;
  if (candidate < distance) {
   best = index;
   distance = candidate;
  }
 }
 return best;
}

export function placeFormationMember(placements, index, team, cell, grids) {
 const member = placements[index];
 const marker = grids[team]?.[cell];
 if (!member || member.team !== team || !marker || member.cell === cell) return [];

 const occupied = placements.findIndex(item => item.team === team && item.cell === cell);
 if (occupied !== -1) {
  placements[occupied].cell = member.cell;
  placements[occupied].position = member.position.slice();
  placements[occupied].facing = member.facing;
 }
 member.cell = cell;
 member.position = marker.position.slice();
 member.facing = marker.facing;
 return occupied === -1 ? [index] : [index, occupied];
}
