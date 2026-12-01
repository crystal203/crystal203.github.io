import {formationColumns,formationHeroOptions,formationRows} from './formation.js';
import {normalizeEquipment} from './equipment.js';

const storageKey='gtcolo.team-presets.v1';
const schema='gtcolo.team-preset';
const memberCount=4;
const cellCount=formationColumns*formationRows;
const teamNames=['我方','敌方'];

export const teamPresetNameLimit=60;

export function teamPresetName(name){
 if(typeof name!=='string'||!name.trim()||name.trim().length>teamPresetNameLimit)
  throw Error(`预设名称须为 1–${teamPresetNameLimit} 个字符。`);
 return name.trim();
}

function validatePreset(data,heroes,catalog){
 const name=teamPresetName(data?.name);
 const {team,members}=data;
 if(![0,1].includes(team)||!Array.isArray(members)||members.length!==memberCount)
  throw Error('预设需要包含一个阵营和四名队员。');
 const roster=new Map(heroes.map(hero=>[hero.key,hero]));
 const usedKeys=new Set(),usedCells=new Set();
 const saved=members.map(member=>{
  const {key,cell,equipment}=member??{};
  const hero=roster.get(key);
  if(!hero||usedKeys.has(key))throw Error('预设包含未知或重复的角色。');
  if(!Number.isInteger(cell)||cell<0||cell>=cellCount||usedCells.has(cell))
   throw Error('预设包含无效或重复的站位。');
  if(!equipment||typeof equipment!=='object'||Array.isArray(equipment))
   throw Error('预设缺少角色配装。');
  const normalized=normalizeEquipment(equipment,catalog,hero);
  for(const slot of ['accessory','cards','merch','relic','shield','secondary','shieldSecondary','relicMain']){
   if(!Object.hasOwn(equipment,slot))continue;
   const before=equipment[slot],after=normalized[slot];
   const matches=Array.isArray(before)?before.length===after?.length&&before.every((id,i)=>id===after[i]):
    before===(after??0);
   if(!matches)throw Error(`${hero.name}的预设包含无效装备或词条。`);
  }
  usedKeys.add(key);usedCells.add(cell);
  return {key,cell,equipment:normalized,...formationHeroOptions(member)};
 });
 return {name,team,members:saved};
}

export function captureTeamPreset(name,team,placements,heroes,catalog){
 const members=placements.filter(placement=>placement.team===team)
  .map(member=>({key:member.key,cell:member.cell,equipment:member.equipment,...formationHeroOptions(member)}));
 return validatePreset({name,team,members},heroes,catalog);
}

export function placeTeamPreset(preset,team,placements,grids){
 const grid=grids[team];
 if(!grid)throw Error('预设指定的阵营无效。');
 const members=preset.members.map((member,index)=>{
  const {key,cell,equipment}=member;
  // Native my_N/other_N markers use matching team-relative slots.
  // The destination grid supplies the mirrored world position and facing.
  const {position,facing}=grid[cell];
  return {key,cell,equipment:structuredClone(equipment),team,leader:index===0,position:position.slice(),facing,...formationHeroOptions(member)};
 });
 const other=placements.filter(placement=>placement.team!==team);
 return team===0?[...members,...other]:[...other,...members];
}

export function readTeamPresets(heroes,catalog,storage){
 try{
  const stored=JSON.parse(storage.getItem(storageKey));
  if(!Array.isArray(stored))return [];
  return stored.flatMap(row=>{
   if(typeof row?.id!=='string'||!row.id)return [];
   try{return [{...validatePreset(row,heroes,catalog),id:row.id}];}
   catch{return [];}
  });
 }catch{return [];}
}

export function writeTeamPresets(presets,storage){
 storage.setItem(storageKey,JSON.stringify(presets));
}

export function encodeTeamPreset({name,team,members}){
 return JSON.stringify({schema,version:1,name,team,members},null,2);
}

export function decodeTeamPreset(text,heroes,catalog){
 const data=JSON.parse(text.replace(/^\uFEFF/,''));
 if(data?.schema!==schema||data.version!==1)throw Error('此 JSON 不是受支持的队伍预设。');
 return validatePreset(data,heroes,catalog);
}

export function teamPresetLabel(team){
 return teamNames[team];
}
