// Oak.Constants.DefaultPoisonAilmentBuffId/Level. The native status animation
// uses a separate timer from the damage buff started by StartPoisonAilmentCommand.
const defaultBuffId=55001;
const defaultLevel=20;

export function applyPoisonAilment(game, target, source, info={}) {
 const id=info.poisonBuffId??info.PoisonBuffId??defaultBuffId;
 const level=info.poisonBuffLevel??info.PoisonBuffLevel??defaultLevel;
 const spec=game.buffSpecs(source).find(row=>row.Id===id);
 if(spec?.ClassName==='Poison')applyPoisonBuff(game,target,source,spec,level);
}

export function applyPoisonBuff(game, target, source, spec, level) {
 const duration=Math.fround(Math.fround(spec.DurationBase??0)+Math.fround(Math.fround(spec.DurationAdd??0)*level));
 const interval=Math.fround(spec.Tick??.5);
 const modifier=Math.fround(Math.fround(spec.DamageBase??0)+Math.fround(Math.fround(spec.DamageAdd??0)*level));
 if(interval<=0||duration<interval||modifier<=0)return;
 const dpsBased=spec.DamageType?.toLowerCase()==='dps';
 if(game.resistsDebuff(target,dpsBased?'Poison':'Downfall'))return;
 const key=spec.BuffGroup??spec.Name;
 target.poisonBuffs??=new Map();
 const last=target.poisonBuffs.get(key);
 if(last&&last.elapsed<last.duration&&Math.fround(last.modifier/last.interval)>Math.fround(modifier/interval))return;
 const maximumTicks=Math.floor(Math.fround(duration/interval));
 target.poisonBuffs.set(key,{source,spec,level,interval,modifier,start:game.time,expires:game.time+duration,duration,elapsed:0,ticks:0,maximumTicks,
  damageType:dpsBased?'DotDamage':'Downfall'});
 return true;
}

export function clearPoisonAilment(target) {
 target.poisonBuffs?.clear();
}

export function tickPoisonAilment(game, target, dt) {
 if(!target.poisonBuffs)return;
 for(const [key,buff] of target.poisonBuffs) {
  if(buff.start===game.time)continue;
  // TickCounter advances the single-precision elapsed time and clamps the tick count.
  buff.elapsed=Math.fround(buff.elapsed+Math.fround(dt));
  const due=Math.min(buff.maximumTicks,Math.floor(Math.fround(buff.elapsed/buff.interval)));
  const dpsBased=buff.damageType==='DotDamage';
  while(target.hp>0&&buff.ticks<due) {
   buff.ticks++;
   const modifier=dpsBased?Math.fround(Math.fround(buff.source.hero.attackToDps)*buff.modifier):buff.modifier;
   game.damage(buff.source,target,{modifier,damageType:buff.damageType,useRawAttack:dpsBased},'dot');
  }
  if(buff.elapsed>=buff.duration||target.hp<=0)target.poisonBuffs.delete(key);
 }
}
