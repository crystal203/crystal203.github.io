import {magnitude} from './equipment.js';

const storageKey='gtcolo.account-bonuses.v2';
const previousStorageKey='gtcolo.account-bonuses.v1';
const fields={
 TotalAttackScale:['attack','AttackScale'],
 DefenseScale:['defense','DefenseScale'],
 HpScale:['hp','HpScale'],
 SuperSkillScale:['skill','AttackScale'],
};
const sources=[
 ['ItemCollection','道具图鉴','base'],
 ['HeroCollection','英雄图鉴','base'],
 ['GuardianLevel','守护者等级','final'],
 ['GuardianMastery','守护者精通','final'],
];
const weaponNames={onehandsword:'单手剑',twohandsword:'双手剑',assaultrifle:'枪械',bow:'弓',basket:'篮子',staff:'法杖',
 gauntlet:'拳套',claw:'爪',shield:'盾牌',accessory:'饰品'};
const slotNames={OrbType:'魔卡',MerchType:'周边',RelicType:'遗物'};
const classNames={melee:'战士',projectile:'射手',tanker:'坦克',supporter:'辅助'};
const cache=new WeakMap();

export function accountBonusSchema(roster,options){
 const cached=cache.get(roster);
 if(cached?.options===options)return cached.groups;
 const groups=new Map();
 for(const [section,label,layer] of sources){
  const mastery=section==='GuardianMastery';
  const rows=section==='GuardianMastery'?roster.guardianMasteryOptions??[]:roster.accountOptions[section]??[];
  const skillByOption=mastery?new Map(Object.entries(roster.guardianMastery.skills).flatMap(([id,ids])=>ids.map(optionId=>[optionId,id]))):null;
  for(const {OptionId,Level=0} of rows){
   const option=options[OptionId],field=fields[option?.Class];
   if(!field)continue;
   const [stat,property]=field;
   const type=option.CoopClassType?.toLowerCase(),weapon=option.WeaponType,slot=option.ConditionType;
   const suffix=type??weapon??(slotNames[slot]?slot:null);
   const id=suffix?section+'.'+suffix:section;
   if(!groups.has(id))groups.set(id,{id,section,label:suffix?(classNames[suffix]??weaponNames[suffix]??slotNames[suffix]):label,layer,type,weapon,slot,values:{}});
   const group=groups.get(id),{values}=group;
   values[stat]=(values[stat]??0)+magnitude(option,property,Level);
   if(mastery){
    const skillId=skillByOption.get(OptionId);
    const defaultLevel=roster.accountOptions.GuardianMastery.GuardianMasterySkill[skillId]??0;
    const curve=roster.guardianMastery.optionLevels.map(level=>level===0?0:magnitude(option,property,level));
    (group.levels??={})[stat]={defaultLevel,curve};
   }
  }
 }
 const rows=[...groups.values()];
 cache.set(roster,{options,groups:rows});
 return rows;
}

export function normalizeAccountBonuses(input,groups,legacy=false){
 return [0,1].map(team=>Object.fromEntries(groups.flatMap(({id,values,levels})=>{
  const overrides=Object.fromEntries(Object.keys(values).flatMap(stat=>{
   const v=input?.[team]?.[id]?.[stat];
   if(!Number.isFinite(v)||v<0)return [];
   const mastery=levels?.[stat];
   if(mastery){
    const {defaultLevel,curve}=mastery;
    const level=legacy?curve.reduce((best,bonus,index)=>Math.abs(v-bonus)<Math.abs(v-curve[best])?index:best,0):v;
    return Number.isInteger(level)&&level<curve.length&&level!==defaultLevel?[[stat,level]]:[];
   }
   return Math.abs(v-values[stat])>1e-9?[[stat,v]]:[];
  }));
  return Object.keys(overrides).length?[[id,overrides]]:[];
 })));
}

export function loadAccountBonuses(groups){
 try{
  const saved=localStorage.getItem(storageKey);
  return normalizeAccountBonuses(JSON.parse(saved??localStorage.getItem(previousStorageKey)),groups,saved==null);
 }
 catch{return [{},{}];}
}

export function saveAccountBonuses(values){
 localStorage.setItem(storageKey,JSON.stringify(values));
}

export function accountBonusLayers(roster,options,hero,gear,weaponTypes,settings){
 const base={attack:0,defense:0,hp:0,skill:0},final={attack:0,defense:0,hp:0},applied=[];
 for(const group of accountBonusSchema(roster,options)){
  if(group.type&&group.type!==hero.spec.CoopClass||group.weapon&&!weaponTypes.has(group.weapon))continue;
  if(group.slot==='OrbType'&&!gear.cards.some(Boolean)||group.slot==='MerchType'&&!gear.merch||group.slot==='RelicType'&&!gear.relic)continue;
  const values={};
  for(const [stat,value] of Object.entries(group.values)){
   const layer=group.layer==='final'&&stat!=='skill'?final:base;
   const override=settings?.[group.id]?.[stat],mastery=group.levels?.[stat];
   const bonus=mastery?(mastery.curve[override??mastery.defaultLevel]??value):(override??value);
   layer[stat]+=bonus;
   if(bonus)values[stat]=bonus;
  }
  if(Object.keys(values).length)applied.push({section:group.section,id:group.id,label:group.label,values});
 }
 return {base,final,applied};
}
