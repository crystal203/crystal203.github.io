import {magnitude} from './equipment.js';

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
 const duration=magnitude(spec,'Duration',level);
 const interval=spec.Tick??.5;
 const modifier=magnitude(spec,'Damage',level);
 if(interval<=0||duration<interval||modifier<=0)return;
 const key=spec.BuffGroup??spec.Name;
 target.poisonBuffs??=new Map();
 const last=target.poisonBuffs.get(key);
 if(last&&last.expires>game.time&&last.modifier/last.interval>modifier/interval)return;
 target.poisonBuffs.set(key,{source,spec,level,interval,modifier,start:game.time,expires:game.time+duration,next:1,
  damageType:spec.DamageType?.toLowerCase()==='dps'?'DotDamage':'Downfall'});
}

export function clearPoisonAilment(target) {
 target.poisonBuffs?.clear();
}

export function tickPoisonAilment(game, target) {
 if(!target.poisonBuffs)return;
 for(const [key,buff] of target.poisonBuffs) {
  const end=Math.min(buff.expires,game.time)+1e-8;
  while(target.hp>0&&buff.start+buff.interval*buff.next<=end) {
   buff.next++;
   game.damage(buff.source,target,{modifier:buff.modifier,damageType:buff.damageType},'dot');
  }
  if(buff.expires<=game.time+1e-8||target.hp<=0)target.poisonBuffs.delete(key);
 }
}
