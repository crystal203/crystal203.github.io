import {growthFactor,heroStats} from '/gtlibrary/gtwiki/stats.js';
import {gearRows,magnitude} from './equipment.js';
import {accountBonusLayers} from './account-bonuses.js';

const fields={
 TotalAttackScale:['attack','AttackScale'], HpScale:['hp','HpScale'], DefenseScale:['defense','DefenseScale'],
 RecoveryScale:['recovery','RecoveryScale'], SuperSkillScale:['skill','AttackScale'], ManaRegenScale:['regen','Scale'],
 CriticalChanceUp:['critical','CriticalUp'],
 ShieldGenerationOnBattleStart:['shield','Generation'],
};
const weaponElements={water:'ice',basic:'none'};
const weaponAttackFields={none:'Damage',fire:'FireDamage',earth:'EarthDamage',ice:'IceDamage',water:'IceDamage',light:'LightDamage',darkness:'DarknessDamage'};
const slotConditions={OrbType:'cards',MerchType:'merch',RelicType:'relic'};

export function maxStats(hero,roster,options,equipment,catalog,relicSet,accountSettings){
 const saved=hero.perfectHero, w=saved.Weapon1, spec=hero.weaponSpec;
 const mainWeapon=[...spec.StaticOptions,...w.Options,...(spec.EngraveStaticOptions||[]),...(w.EngraveOptions||[])];
 const rows=[...hero.spec.Options,...saved.CharacterBlessOptions,
  ...hero.growth.awakening.options.map(r=>({OptionId:r.OptionId,Level:r.OptionLevel})),
  ...mainWeapon];
 const totals={};
 const equipmentEffects=[],battleStartShieldRates=[];
 const gear=gearRows(equipment,catalog,hero);
 const equipped=new Set(gear.rows);
 const weaponTypes=new Set([spec.WeaponType,...gear.defensive.map(slot=>slot.type)]);
 const {base,final,applied}=accountBonusLayers(roster,options,hero,gear.loadout,weaponTypes,accountSettings);
 const values={...base,final,recovery:0,critical:spec.Critical||0,regen:0,element:0,shield:0,
  damageReduction:0,criticalResistance:0,criticalScale:0,debuffResistance:{}};
 const attackElement=hero.spec.ElementalType.toLowerCase();
 const element=weaponElements[attackElement]??attackElement;
 const localOption=(list,cls,field,condition=()=>true)=>list.reduce((sum,row)=>{
  const o=options[row.OptionId]??catalog?.optionSpecs?.[row.OptionId];
  return sum+(o?.Class===cls&&condition(o)?magnitude(o,field,row.Level??0):0);
 },0);
 const weaponLevel=hero.weaponLevel??hero.level,growth=spec.StatGrowthRate??1;
 let defense=(spec.Defense??0)*growthFactor(growth,weaponLevel,'defense')*(1+localOption(mainWeapon,'WeaponDefenseUp','DefUp'));
 let flatHp=(spec.Hp??0)*growthFactor(growth,weaponLevel,'hp')*(1+localOption(mainWeapon,'WeaponHpUp','HpUp'));
 for(const {item,rows} of gear.defensive){
  defense+=item.defense*growthFactor(item.growth,item.level,'defense')*(1+localOption(rows,'WeaponDefenseUp','DefUp'));
  flatHp+=(item.hp??0)*growthFactor(item.growth,item.level,'hp')*(1+localOption(rows,'WeaponHpUp','HpUp'));
  values.damageReduction+=item.durability??0;
 }
 for(const r of [...rows,...(roster.accountOptions.HeavenHold??[]),...gear.rows]){
  const o=options[r.OptionId]??catalog?.optionSpecs?.[r.OptionId];if(!o)continue;
  if(o.ConditionType==='WeaponType'&&!weaponTypes.has(o.WeaponType))continue;
  if(o.WeaponTypes&&!o.WeaponTypes.some(type=>weaponTypes.has(type)))continue;
  if(o.ConditionType==='CoopClassType'&&o.CoopClassType.toLowerCase()!==hero.spec.CoopClass)continue;
  const slot=slotConditions[o.ConditionType];
  if(slot&&(slot==='cards'?!gear.loadout.cards.some(Boolean):!gear.loadout[slot]))continue;
  if(o.CharacterOriginIds&&!o.CharacterOriginIds.includes(hero.origin))continue;
  const level=r.Level||0;
  const f=fields[o.Class];
  if(f){
   const value=magnitude(o,f[1],level);
   values[f[0]]+=value;
   if(o.Class==='ShieldGenerationOnBattleStart')battleStartShieldRates.push(value);
  }
  switch(o.Class){
   case 'WeaponDamageReduction':
   case 'RawDamageReductionAdd': values.damageReduction+=magnitude(o,'DamageReduction',level);break;
   case 'CriticalResistanceUp': values.criticalResistance+=magnitude(o,'CriticalResistance',level);break;
   case 'CriticalMultiplierScaleUp': values.criticalScale+=magnitude(o,'CriticalUp',level);break;
   case 'ElementalScale': if(o.Elemental===element)values.element+=magnitude(o,'ElementalScale',level);break;
   case 'DebuffResist': values.debuffResistance[o.ResistType]=(values.debuffResistance[o.ResistType]??0)+magnitude(o,'Resist',level);break;
   case 'BuffOnKill':case 'HpRecoveryOnKill':case 'ShieldGenerationOnKill':case 'ManaRecoveryOnKill':
   case 'Lua':case 'MerchOnHit':case 'MerchDamageBoost':case 'MerchConditionShield':case 'TargetConditionDamageBoost':
    if(equipped.has(r))equipmentEffects.push({spec:o,level});break;
  }
  totals[r.OptionId]=(totals[r.OptionId]||0)+level;
 }
 let relicSetBonus;
 if(relicSet){
  const source=catalog.optionSpecs[relicSet.OptionId],buff=catalog.buffSpecs[source.BuffId];
  const field=buff.ClassName==='Critical'?['critical','Critical']:fields[buff.ClassName];
  const amount=magnitude(buff,field[1],relicSet.Level);
  values[field[0]]+=amount;
  relicSetBonus={stat:field[0],value:field[0]==='critical'?amount/100:amount};
 }
 const h=heroStats(hero.spec,hero.level);
 const weaponAttack=(spec[weaponAttackFields[element]]??0)*growthFactor(growth,weaponLevel)*(1+localOption(mainWeapon,'WeaponElementalUp','ElementalUp',o=>o.Elemental===element));
 const attack=(h.Atk/100)*weaponAttack*(1+values.attack+values.element)*(1+values.final.attack);
 const dps=attack*hero.attackToDps;
 const roomAttack=roster.colosseum.DamageModifier??1,roomDefense=roster.colosseum.DefenseModifier??1;
 const rawHp=(h.Hp+flatHp)*(1+values.hp)*(1+values.final.hp);
 return {hp:Math.trunc(rawHp),rawHp,
  defense:(h.Def+defense)*(1+values.defense)*(1+values.final.defense)*roomDefense,attack:attack*roomAttack,dps:dps*roomAttack,rawAttack:attack,
  recovery:(hero.spec.Recovery??0)*(spec.Recovery??0)*growthFactor(growth,weaponLevel,'recovery')*(1+values.recovery),
  critical:values.critical/100,skill:values.skill,regen:values.regen,shield:values.shield,
  shieldItem:gear.shield,battleStartShieldRates,options:totals,values,equipmentEffects,accountBonuses:applied,relicSetBonus};
}
