const scope = 'gtcolo.equipment.v1';

export const emptyEquipment = () => ({accessory:0, cards:[0,0], merch:0, relic:0});

export function supportsShield(hero) {
 return hero.spec.CompatibleWeapons?.default?.includes('shield')??false;
}

export function recommendedEquipment(input,catalog,hero,leader) {
 const card=leader?2607928645:1331775368,main=leader?900006:900003;
 const gear={...input,accessory:9110264,cards:[card,card],relic:190015,relicMain:[main,main,main],merch:152104};
 delete gear.secondary;
 if(supportsShield(hero)){gear.shield=9080314;delete gear.shieldSecondary;}
 return normalizeEquipment(gear,catalog,hero);
}

export function missingEquipment(gear,hero) {
 const slots=[];
 if(!gear?.accessory)slots.push('饰品');
 if(!gear?.cards?.[0])slots.push('魔卡 1');
 if(!gear?.cards?.[1])slots.push('魔卡 2');
 if(!gear?.merch)slots.push('周边');
 if(!gear?.relic)slots.push('遗物');
 if(supportsShield(hero)&&!gear?.shield)slots.push('盾牌');
 return slots;
}

export function battleStyleFor(unit) {
 const {hero,stats,resource}=unit;
 const styles=resource.native.styles;
 if(supportsShield(hero)){
  const offhand=stats.shieldItem?'shield':'none';
  const style=Object.values(styles).find(row=>row.Class===hero.spec.Class&&row.Weapon1===hero.weaponSpec.WeaponType&&row.Weapon2===offhand);
  if(style)return style;
 }
 return styles[hero.battleStyle]??Object.values(styles).find(row=>row.Class===hero.spec.Class);
}

export function normalizeEquipment(input, catalog, hero) {
 const value={...emptyEquipment(),...input};
 const choice=(slot,id)=>catalog?.[slot]?.[id]?.id??0;
 const accessory=choice('accessory',value.accessory),merch=choice('merch',value.merch),relic=choice('relic',value.relic);
 const cards=[choice('cards',value.cards?.[0]),choice('cards',value.cards?.[1])];
 const result={accessory,cards,merch,relic};
 const shield=!hero||supportsShield(hero)?choice('shield',value.shield):0;
 if(shield)result.shield=shield;
 for(const [slot,id,field] of [['accessory',accessory,'secondary'],['shield',shield,'shieldSecondary']]){
  if(!id)continue;
  const row=catalog[slot][id];
  const secondary=Array.isArray(value[field])?value[field]:row.defaultSecondary;
  result[field]=[...new Set(secondary)].filter(id=>row.selectable.some(x=>x.OptionId===id)).slice(0,row.maxSecondary);
 }
 if(relic) {
  result.relicMain=catalog.relic[relic].main.map((pool,i)=>pool.find(r=>r.OptionId===value.relicMain?.[i])?.OptionId
   ??pool.find(r=>r.OptionId===900005)?.OptionId??pool[0].OptionId);
 }
 return result;
}

export function gearRows(input, catalog, hero) {
 const gear=normalizeEquipment(input,catalog,hero),accessory=catalog?.accessory[gear.accessory],relic=catalog?.relic[gear.relic],merch=catalog?.merch[gear.merch];
 const shield=catalog?.shield?.[gear.shield];
 const defensiveRows=(item,secondary)=>item?[...item.options,...item.fixed,...item.selectable.filter(r=>secondary.includes(r.OptionId))]:[];
 const defensive=[{item:accessory,rows:defensiveRows(accessory,gear.secondary),type:'accessory'},
  {item:shield,rows:defensiveRows(shield,gear.shieldSecondary),type:'shield'}].filter(slot=>slot.item);
 const relicRows=relic?[...relic.main.map((pool,i)=>pool.find(r=>r.OptionId===gear.relicMain[i])),...relic.sub]:[];
 const cards=gear.cards.flatMap(id=>catalog?.cards[id]?.options??[]);
 return {accessory,shield,defensive,loadout:gear,rows:[...defensive.flatMap(slot=>slot.rows),...cards,...(merch?.options??[]),...relicRows]};
}

export function copyTeamRelic(drafts, placements, sourceIndex, catalog) {
 const {relic,relicMain}=drafts[sourceIndex];
 if(!relic)return;
 const team=placements[sourceIndex].team;
 for(const [index,placement] of placements.entries())if(placement.team===team) {
  drafts[index]=normalizeEquipment({...drafts[index],relic,relicMain},catalog);
 }
}

export function teamRelicOptions(placements, catalog, drafts) {
 const relics=placements.map((p,i)=>catalog?.relic[(drafts?.[i]??p.equipment)?.relic]);
 return placements.map((p,i)=>{
  const relic=relics[i];
  if(!relic)return;
  const teammates=relics.filter((_,j)=>placements[j].team===p.team);
  if(teammates.length===4&&teammates.every(row=>row?.group===relic.group))return relic.set;
 });
}

export function loadStoredGear(catalog) {
 try {
  const saved=JSON.parse(localStorage.getItem(scope));
  return Object.fromEntries(Object.entries(saved??{}).map(([key,value])=>[key,normalizeEquipment(value,catalog)]));
 } catch {
  return {};
 }
}

export function saveStoredGear(placements) {
 try {
  let prior;
  try{prior=JSON.parse(localStorage.getItem(scope));}catch{}
  const gear={...prior,...Object.fromEntries(placements.map(p=>[`${p.team}:${p.key}`,p.equipment]))};
  localStorage.setItem(scope,JSON.stringify(gear));
 } catch {
  // Keep the current formation usable when browser storage is disabled.
 }
}

export const magnitude = (spec,field,level) => (spec[field+'Base']??0)+(spec[field+'Add']??0)*level;

export function equipmentDamage(game, owner, target) {
 const result={attack:1,defense:1,flat:target.stats.values.damageReduction??0,criticalResistance:target.stats.values.criticalResistance??0,
  criticalScale:owner.stats.values.criticalScale??0};
 const hp=target.hp/target.maxHp;
 for(const {spec,level} of owner.stats.equipmentEffects??[]) {
  if(spec.Class==='TargetConditionDamageBoost')result.attack+=magnitude(spec,'PvpModifier',level);
  if(spec.Class!=='MerchDamageBoost')continue;
  if(spec.OptionType==='CoopClass'&&spec.CoopClass.toLowerCase()===target.hero.spec.CoopClass?.toLowerCase()||
   spec.OptionType==='HpRatio'&&(spec.HighHpRatio!==undefined&&hp>=spec.HighHpRatio||spec.LowHpRatio!==undefined&&hp<=spec.LowHpRatio)) {
   result.attack+=magnitude(spec,'DamageModifier',level);
  }
 }
 for(const {spec,level} of target.stats.equipmentEffects??[])if(spec.ScriptName==='ProtectionBaseSuperMerch') {
  // Lua reads the wearer's SuperSkillDamageMultiplier and returns a float protection factor.
  const skillBonus=Math.max(0,game.superSkillDamageMultiplier(target)-1);
  const protection=skillBonus*Math.fround(spec.ReductionModifierAdd)*level;
  result.defense*=Math.fround(1-Math.min(protection,Math.fround(spec.ProtectionCap)));
 }
 return result;
}

export function equipmentDebuffResistance(unit, type) {
 return unit.stats.values.debuffResistance?.[type]??0;
}

export function pruneEquipmentShield(unit, now) {
 if(!unit.equipmentShields) return;
 const active=[];
 for(const shield of unit.equipmentShields) {
  if(shield.expires<=now)unit.shield=Math.max(0,unit.shield-shield.amount);
  else if(shield.amount>0)active.push(shield);
 }
 unit.equipmentShields=active;
}

export function addEquipmentShield(unit, amount, expires) {
 if(amount<=0)return;
 unit.equipmentShields??=[];
 unit.equipmentShields.push({amount,expires});
 // BuffComparison orders shields by descending remaining duration.
 unit.equipmentShields.sort((a,b)=>b.expires-a.expires);
}

export function consumeEquipmentShield(unit, amount) {
 for(const shield of unit.equipmentShields??[]) {
  const consumed=Math.min(amount,shield.amount);
  shield.amount-=consumed;
  amount-=consumed;
  if(!amount)break;
 }
}

export function onEquipmentDamage(game, owner, target, {equipmentProc=false,passive=false}={}) {
 const time=game.time;
 if(target.hp>0)for(const {spec,level} of target.stats.equipmentEffects??[]) {
  if(spec.Class!=='MerchConditionShield'||target.hp/target.maxHp>spec.TargetHpRate)continue;
  target.equipmentTriggers??=new Map();
  if(target.equipmentTriggers.has(spec.Id))continue;
  const nativeBuff=game.equipmentCatalog?.buffSpecs?.[20502];
  if(!nativeBuff)continue;
  target.equipmentTriggers.set(spec.Id,Infinity);
  game.shield(target,target,target.maxHp*magnitude(spec,'ShieldGenerationRate',level),nativeBuff.Duration);
 }
 if(owner.hp<=0)return;
 for(const {spec,level} of owner.stats.equipmentEffects??[]) {
  if(target.hp===0) {
   switch(spec.Class) {
    case 'HpRecoveryOnKill': game.heal(owner,owner,Math.round(owner.maxHp*magnitude(spec,'Recovery',level))); break;
    case 'ShieldGenerationOnKill': game.shield(owner,owner,owner.maxHp*magnitude(spec,'Generation',level)); break;
    case 'ManaRecoveryOnKill': game.recoverWeaponMana(owner,magnitude(spec,'Recovery',level)); break;
    case 'BuffOnKill': {
     const buff=game.equipmentCatalog?.buffSpecs?.[spec.BuffId];
     if(buff) {
      const previous=owner.buffs.get(buff.BuffGroup);
      const strength=previous?.expires>time?Math.max(previous.level,level):level;
      game.buff(owner,buff.Name,owner,strength);
     }
     break;
    }
   }
  }
  if(equipmentProc||passive||spec.Class!=='MerchOnHit'&&spec.ScriptName!=='OnHitHealMerch')continue;
  const heal=spec.ScriptName==='OnHitHealMerch';
  const recovery=owner.stats.recovery*(1+game.buffValue(owner,'RecoveryScale','RecoveryScale'));
  if(heal&&recovery<=0||!heal&&target.hp<=0)continue;
  owner.equipmentTriggers??=new Map();
  if((owner.equipmentTriggers.get(spec.Id)??0)>time)continue;
  owner.equipmentTriggers.set(spec.Id,time+spec.CoolTime);
  if(heal) {
   const amount=Math.floor(recovery*magnitude(spec,'RecoveryMultiplier',level));
   for(const ally of game.team(owner))game.heal(owner,ally,amount);
  } else {
   game.schedule(time,()=>{
    if(!owner.hp||!target.hp)return;
    game.emit('equipment-effect',{unit:target.id,source:owner.id,preset:spec.TargetPreset});
    game.damage(owner,target,{modifier:magnitude(spec,'DpsMultiplier',level),damageType:spec.BaseDamageType,equipmentProc:true},'equipment');
   });
  }
 }
}
