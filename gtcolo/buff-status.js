import {magnitude} from './equipment.js';

const classes={
 TotalAttackScale:['攻击','AttackScale','ic_atk_buff','ic_atk_debuff'],
 ElementalAttackScale:['属性攻击','AttackScale','ic_atk_buff','ic_atk_debuff'],
 MeleeAttackScale:['近程伤害','AttackScale','ic_atk_buff','ic_atk_debuff'],
 ProjectileAttackScale:['远程伤害','AttackScale','ic_atk_buff','ic_atk_debuff'],
 NormalSkillScale:['普通攻击伤害','AttackScale','ic_atk_buff','ic_atk_debuff'],
 SuperSkillScale:['技能伤害','AttackScale','ic_skill_buff'],
 DefenseScale:['防御','DefenseScale','ic_def_buff','ic_def_debuff'],
 MeleeDefenseScale:['近程防御','DefenseScale','ic_def_buff','ic_def_debuff'],
 ProjectileDefenseScale:['远程防御','DefenseScale','ic_def_buff','ic_def_debuff'],
 DefenseDamageScale:['承伤降低','DefenseScale','ic_buff_all_defense_damage_up'],
 DamageResistance:['属性抗性','Resistance','ic_def_buff','ic_ground_debuff',.01],
 DamageReduction:['固定减伤',null,'ic_def_buff'],
 Critical:['暴击率','Critical','ic_critical_buff','ic_critical_debuff',.01],
 CriticalMultiplierScale:['暴击伤害','CriticalScale','ic_critical_buff'],
 CriticalResistance:['暴击抗性','CriticalResistance','ic_critical_resist_buff','ic_critical_debuff',.01],
 ManaRegenScale:['专武回能','Scale','ic_mana_buff','ic_mana_debuff'],
 SpeedScale:['移速','SpeedScale','ic_speed_buff','ic_speed_debuff'],
 HpScale:['最大生命','HpScale','ic_heart_buff'],
 RecoveryScale:['恢复能力','RecoveryScale','ic_recovery_buff'],
 HealIncomingScale:['受到治疗','Scale','ic_heal_buff','ic_heal_debuff'],
 AilmentResistanceScale:['异常抗性','Resist','ic_rules_ailment_resist_buff','ic_def_debuff'],
 DebuffResistanceScale:['负面效果抵抗','Scale','ic_debuff_immunity_'],
 NoDamage:['伤害免疫',null,'ic_buff_immune'],
 SilenceWeaponSkill:['专武沉默',null,null,'ic_silence_debuff'],
 Poison:['持续伤害',null,null,'ic_poison_debuff'],
};
const percent=new Intl.NumberFormat('zh-CN',{style:'percent',maximumFractionDigits:1,signDisplay:'always'});

function describeBuffs(unit,buffs,time){
 return buffs.filter(buff=>buff.expires>time&&(buff.spec.ClassName!=='ElementalAttackScale'||buff.spec.Elemental===unit.hero.spec.ElementalType))
 .flatMap(({spec,level=0,stacks=1,expires})=>{
  const type=spec.ClassName.replace(/^Stackable/,'').replace(/^SymbolAttackScale$/,'TotalAttackScale').replace(/^SymbolDefenseScale$/,'DefenseScale');
  const [label,field,positive,negative,factor=1]=classes[type]??[spec.CustomIconName?'角色特殊效果':spec.Name];
  const amount=field?magnitude(spec,field,level)*stacks*factor:null;
  if(amount===0&&!spec.CustomIconName)return [];
  const bad=amount<0||!positive&&!!negative;
  const icon=spec.CustomIconName??spec.IconName??(bad?negative:positive)??'buff_default.png';
  const amountLabel=amount?' '+percent.format(amount):'';
  const seconds=Number.isFinite(expires)?Math.ceil(expires-time):null;
  return [{key:spec.Name,icon,label:label+amountLabel,negative:bad,stacks,seconds}];
 });
}

export function unitBuffs(unit,time){
 const buffs=[...(unit.buffs?.values()??[]),...(unit.poisonBuffs?.values()??[])].filter(buff=>!buff.preBattle);
 const rows=describeBuffs(unit,buffs,time);
 if(unit.shield>0)rows.unshift({key:'shield',icon:'ic_def_buff',label:'护盾 '+Math.round(unit.shield).toLocaleString('zh-CN'),negative:false,stacks:1,seconds:null});
 return rows;
}

export function preBattleBuffs(unit,leaderOpeningBuff){
 const buffs=[...unit.buffs.values()].filter(buff=>buff.preBattle);
 if(leaderOpeningBuff&&!buffs.some(buff=>buff.spec.Name===leaderOpeningBuff.spec.Name)){
  buffs.push({...leaderOpeningBuff,expires:Infinity});
 }
 return describeBuffs(unit,buffs,0);
}
