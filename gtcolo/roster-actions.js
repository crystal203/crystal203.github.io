import {facingVectors} from '/gtlibrary/gtfx/targeting.js';
import {UnityRand} from '/gtlibrary/gtfx/native-random.js';
import {dabinAimOffsets} from './native-combat-resources.js';
import {boundsDistance,moveCharacter,overlapsArea,pointToCharacterXZ,projectileContact} from './movement.js';

const frame=1/60;
const add=(a,b,k=1)=>a.map((value,i)=>value+b[i]*k);
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[2]-b[2]);
const aim=(from,to,fallback)=>{
 const length=distance(from,to);
 return length>1e-6?[(to[0]-from[0])/length,0,(to[2]-from[2])/length]:fallback;
};
const rotate=([x,,z],degrees)=>{
 const angle=degrees*Math.PI/180;
 return [x*Math.cos(angle)+z*Math.sin(angle),0,z*Math.cos(angle)-x*Math.sin(angle)];
};
const clamp=value=>Math.min(1,Math.max(0,value));
const ground=([x,,z])=>[x,0,z];
const projectileRange=spec=>spec.Speed*spec.Lifetime+(spec.Accel??0)*spec.Lifetime**2/2;
const defaultSearchRange=7;
const comboWeaponUsers=new Set(['dokkaebi','invaderknight','fallenqueen','legendaryhero','fireharpy','sunyeo']);

export function selectRosterActionTarget(game,u,kind,action,locked){
 const key=u.hero.key;
 if(kind==='role'&&key==='summerandroid'){
  const mark=game.buffSpec(u,game.option(u,'cwp').LastTargetBuffName);
  const marked=game.enemies(u).find(enemy=>enemy.buffs.get(mark.BuffGroup)?.senderId===u.id);
  if(marked)return marked;
 }
 if(kind==='role'&&key==='summerrie'){
  const enemies=game.enemies(u).filter(enemy=>boundsDistance(u.position,enemy.position)<=7);
  return enemies.find(enemy=>enemy.leader)??enemies.sort((a,b)=>distance(u.position,b.position)-distance(u.position,a.position))[0];
 }
 const combo=kind==='cwp'&&comboWeaponUsers.has(key)||kind==='role'&&key==='legendaryhero';
 const closest=kind==='cwp'&&['idolcaptain','villainredhood'].includes(key)&&action.SearchType==='Closest';
 if(!combo&&!closest)return locked;
 const range=closest?action.Range:key==='invaderknight'||kind==='role'?defaultSearchRange:action.SearchRange;
 // battle_util.get_combo_target first consults the active normal action.
 if(combo&&u.action?.kind==='basic'){
  const target=game.get(u.action.targetId);
  if(target?.hp>0&&distance(u.position,target.position)<=range)return target;
  if(locked?.hp>0)return locked;
 }
 return game.enemies(u).filter(enemy=>overlapsArea(enemy.position,u.position,{radius:range}))
  .sort((a,b)=>distance(u.position,a.position)-distance(u.position,b.position))[0];
}

export function canUseRosterAction(game,u,target,kind,action){
 const key=u.hero.key,projectiles=u.resource.native.projectiles;
 // Lua battle_init.lua supplies the distance scale for the new Lua actions.
 const hittableScale=.8;
 const gap=boundsDistance(u.position,target.position);
 const dashReach=(duration,speed)=>{
  const end=add(u.position,aim(u.position,target.position,[1,0,0]),duration*speed*.6/2);
  return distance(u.position,moveCharacter(u,end,game.units,game.bounds));
 };
 if(kind==='basic'){
  if(key==='summerandroid')return gap<=projectileRange(projectiles[action.ProjectileInfo[0].Name])*hittableScale;
  if(key==='forestelf')return gap<=projectileRange(projectiles[action.ProjectileInfo[0].Name])*hittableScale;
  if(key==='villainredhood'){
   const myth=game.optionById(u,action.ManualMythOptionId);
   return gap<=projectileRange(projectiles[myth.ProjectileName])*hittableScale;
  }
  if(key==='succubusnoble')return gap<=chargeActionRange(game,u)+1e-5;
  if(key==='invaderknight')return gap<=dashReach(action.DashDuration,action.DashSpeed)+(action.AttackType==='wave'?action.Length*.4:action.Radius*hittableScale);
  if(key==='fallenqueen')return gap<=action.SearchRange*hittableScale;
  // Blossom expands the hit area after the Lua action caches its AI trigger distance.
  if(key==='dokkaebi')return gap<=u.resource.native.actions[action.Name].Radius*hittableScale;
  if(key==='idolcaptain')return gap<=projectileRange(projectiles[action.MythProjName[0]]);
  if(key==='fireharpy')return gap<=dashReach(action.DashDuration,action.DashSpeed*(action.DashMultiplier??1))+action.Offset+action.Radius*(action.RadiusMultiplier??1)*hittableScale;
  if(key==='sunyeo')return gap<=action.SearchRange*hittableScale;
  if(key==='legendaryhero'){
   const proj=action.ThrowProjectileInfo?.[0]??action.SlashProjectileInfo?.[0];
   if(proj)return gap<=projectileRange(projectiles[proj.Name])*hittableScale;
   return gap<=dashReach(action.DashDuration,action.DashSpeed*(1+action.DashMultiplier))+(action.Length??action.Radius)*(1+action.SizeMultiplier)*hittableScale;
  }
  return true;
 }
 if(kind!=='role'&&kind!=='cwp')return true;
 if(key==='idolcaptain'||key==='villainredhood')return gap<=action.Range;
 if(key==='succubusnoble'&&kind==='cwp')return gap<=action.Offset+action.Distance*(action.Limit-1)+action.Radius;
 let range=Infinity;
 if(key==='summerandroid')range=(kind==='role'?projectileRange(projectiles[action.ProjectileInfo[0].Name]):action.AttackRange)*hittableScale;
 if(key==='forestelf')range=projectileRange(projectiles[action.ProjectileInfo[0].Name])*hittableScale;
 if(key==='invaderknight')range=kind==='role'?5*hittableScale:
  dashReach(Math.min(action.DashDuration,action.HitTiming[0]-action.DashTiming),action.DashSpeed)+action.Offset+action.Length*.4;
 if(key==='dokkaebi')range=projectileRange(projectiles[action.ProjectileInfo[0].Name])*hittableScale;
 if(key==='fallenqueen')range=kind==='role'?action.SearchRange*hittableScale:
  action.ShootOffset+projectileRange(projectiles[action.MythProjectileInfo[0].Name])*hittableScale;
 if(key==='legendaryhero')range=(kind==='role'?action.Length:action.AttackRange)*hittableScale;
 if(key==='fireharpy'&&kind==='cwp')range=action.Length*hittableScale;
 if(key==='sunyeo'&&kind==='cwp')range=action.SearchRange*hittableScale;
 return gap<=range;
}

export function chargeActionRange(game,u){
 const projectile=game.option(u,'cwp').ProjectileInfo?.[0];
 return projectile?projectileRange(u.resource.native.projectiles[projectile.Name])*.8:undefined;
}

// Swept hit tests use the same body and wall geometry as graph projectiles.
function launch(game,u,spec,start,direction,onHit,onEnd,settings={}){
 const began=game.time,speed=settings.speed??spec.Speed??0,accel=spec.Accel??0;
 const life=settings.overrideLifetime??Math.min(spec.Lifetime,settings.flightTime??Infinity);
 const hits=new Set(settings.ignores??(settings.ignore==null?[]:[settings.ignore]));
 function advance(from,t0,t){
  if(game.state!=='running'||u.hp<=0&&!settings.continueAfterDeath)return;
  const destination=typeof settings.destination==='function'?settings.destination():settings.destination;
  if(destination){
   const toward=aim(from,destination,direction);
   const angle=Math.atan2(direction[2]*toward[0]-direction[0]*toward[2],
    direction[0]*toward[0]+direction[2]*toward[2])*180/Math.PI;
   const turn=spec.HomingAngularSpeed*(t-t0);
   direction=rotate(direction,Math.min(turn,Math.max(-turn,angle)));
  }
  const to=add(from,direction,speed*(t-t0)+accel*(t*t-t0*t0)/2);
  let hit;
  while((hit=projectileContact(from,to,game.enemies(u).filter(enemy=>!hits.has(enemy.id)),spec,settings.ignoreWalls?[]:game.bounds.walls))){
   const contact=add(from,add(to,from,-1),hit.time);
   if(!hit.target){onEnd?.(contact,'wall');return;}
   hits.add(hit.target.id);
   const stop=onHit?.(hit.target,contact);
   if(stop||!settings.pierce){onEnd?.(contact,'target');return;}
   from=contact;
  }
  if(t>=life){onEnd?.(to,'expired');return;}
  const next=Math.min(life,t+frame);
  game.schedule(began+next,()=>advance(to,t,next));
 }
 const first=Math.min(life,frame);
 game.schedule(began+first,()=>advance(start,0,first));
}

export function applyRosterBattleStart(game,u){
 if(u.hero.key==='forestelf')u.forestElfBuffAt=game.time+game.option(u,'special').RequireTime;
 if(u.hero.key==='sunyeo'){
  const special=game.option(u,'special');
  for(const member of game.team(u))if(member.hero.spec.ElementalType===u.hero.spec.ElementalType)game.buff(member,special.BuffName,u,0,Infinity,true);
 }
 if(u.hero.key!=='fallenqueen')return;
 const special=game.option(u,'special');
 game.buff(u,special.CritResBuffName,u);
 u.fallenQueenWeakDebuffs=new Set();
 for(const enemy of game.enemies(u)){
  game.buff(enemy,special.ExistDebuffName,u);
  if(game.buff(enemy,special.DebuffName,u))u.fallenQueenWeakDebuffs.add(enemy.id);
 }
}

export function tickForestElfOption(game,u){
 if(!(game.time+1e-9>=u.forestElfBuffAt))return;
 const {RequireTime,BuffName,CritMultBuffName}=game.option(u,'special');
 const spec=game.buffSpec(u,BuffName);
 const stacks=u.buffs.get(spec.BuffGroup)?.stacks??0;
 u.forestElfBuffAt+=RequireTime;
 for(const ally of game.team(u)){
  game.buff(ally,BuffName,u);
  if(stacks>=spec.StackCap-1)game.buff(ally,CritMultBuffName,u);
 }
}

export function applyRosterBattleLeave(game,u){
 if(u.hero.key!=='fallenqueen')return;
 const special=game.option(u,'special'),specs=game.buffSpecs(u);
 const strong=specs.find(spec=>spec.Name===special.ExistDebuffName);
 const weak=specs.find(spec=>spec.Name===special.DebuffName);
 for(const enemy of game.enemies(u)){
  const active=enemy.buffs.get(strong.BuffGroup);
  if(active?.name!==strong.Name||active.senderId!==u.id)continue;
  if(u.fallenQueenWeakDebuffs.has(enemy.id)){
   enemy.buffs.set(strong.BuffGroup,{...active,spec:weak,name:weak.Name});
  }else enemy.buffs.delete(strong.BuffGroup);
 }
 u.buffs.delete(special.CritResBuffName);
}

export function rosterAction(game,u,kind,a,options,target,module){
 const character=u.hero.key,simulate=actions[character];
 if(!simulate)return false;
 const events=[],projectiles=u.resource.native.projectiles;
 const facing=facingVectors[options.direction];
 const forward=aim(u.position,target.position,facing),origin=u.position.slice();
 let lastAim=forward;
 const liveAim=()=>{
  if(target.hp>0)lastAim=aim(u.position,target.position,lastAim);
  return lastAim;
 };
 const special=game.option(u,'special'),weapon=game.option(u,'cwp');
 const at=(time,run)=>events.push({time,run});
 const dmg=(enemy,modifier,extra={})=>game.damage(u,enemy,{modifier,damageType:a.BaseDamageType??'Projectile',...extra},kind);
 const area=(center,shape,callback)=>{
  const enemies=game.enemies(u).filter(enemy=>overlapsArea(enemy.position,center,shape));
  for(const enemy of enemies)callback(enemy);
  return enemies.length;
 };
 const shot=(name,start,direction,hit,end,settings={})=>{
  const spec=projectiles[name];
  if(!spec)throw Error('缺少原生投射物 '+name);
  launch(game,u,spec,start,direction,hit,end,{pierce:spec.PenetrateType==='All',...settings});
 };
 const dash=(direction=forward,targetBound=false)=>{
  if(!(a.DashDuration>0))return;
  const reach=a.DashSpeed*(1+(a.DashMultiplier??0))*.6*a.DashDuration*.5;
  module.dash={delay:a.DashTiming??a.ShootTiming,duration:a.DashDuration,direction,
   distance:targetBound?Math.min(reach,boundsDistance(u.position,target.position)):reach,slide:false};
  // The preview bakes character displacement into its animation path.
  // Colosseum sweeps the dash through live collisions instead.
  module.actor.graphPath=[{time:0,position:[0,0,0]}];
 };
 const connect=(enemy,last)=>last&&enemy===target?{ailment:{kind:a.Connect.toLowerCase(),gauge:100},forceAilment:true}:{};
 const skill=a.OverrideModifierBase??a.ModifierBase+(a.ModifierAdd??0)*(options.skillLevel-1);
 const ailment=a.Ailment?{kind:a.Ailment,gauge:a.AilmentGauge+(a.AilmentGaugeAdd??0)*(options.skillLevel-1)}:null;
 const delayedArea=(time,run)=>game.schedule(game.time+time,()=>{if(game.state==='running')run();});
 simulate({game,u,kind,a,target,module,forward,origin,seed:options.seed,options,liveAim,special,weapon,at,dmg,area,shot,dash,connect,skill,ailment,delayedArea});
 if(Number.isFinite(module.aimUntil))module.sampleAim=liveAim;
 const cost=module.staminaCost??a.StaminaPerAction??0;
 module.graphTrace={events,stamina:{before:u.stamina,after:u.stamina-cost>1e-6?u.stamina-cost:0}};
 return true;
}

function dokkaebi({game,u,kind,a,target,module,forward,liveAim,special,at,dmg,area,shot,dash,connect,skill,ailment,delayedArea}){
 const exclusive=game.option(u,'cwp');
 const conversion=()=>1+Math.min(Math.max(0,u.stats.skill+game.buffValue(u,'SuperSkillScale','AttackScale'))*exclusive.ConvertRatio,
  kind==='basic'?exclusive.ManualDpsMultiplier:exclusive.RoleDpsMultiplier);
 if(kind==='basic'){
  module.movementRelease=true;
  at(0,()=>{
   const started=u.attackWindow>0&&u.dokkaebiAttackWindow===u.attackWindow;
   u.dokkaebiAttackWindow=u.attackWindow;
   u.dokkaebiActionCount=started?u.dokkaebiActionCount+1:0;
   const prepare=Math.floor(exclusive.PrepareTime/a.ActionDuration),cycle=Math.floor(exclusive.CoolTime/a.ActionDuration);
   if(u.dokkaebiActionCount>=prepare&&(u.dokkaebiActionCount-prepare)%cycle===0){
    for(const ally of game.team(u))if(ally.hero.spec.ElementalType==='None')game.buff(ally,exclusive.ManualBuffName,u);
   }
  });
  for(const time of a.HitTiming)at(time,()=>{
   const hit=area(u.position,{radius:a.Radius,angle:a.Angle,direction:liveAim()},enemy=>{
    dmg(enemy,a.ModifierBase*conversion()/a.HitTiming.length);
    game.buff(enemy,game.optionById(u,320542).ManualDebuffName,u);
   });
   if(!hit)return;
   for(const ally of game.team(u))game.buff(ally,special.ManualBuffName,u);
   u.dokkaebiHits=(u.dokkaebiHits??0)+1;
   if(u.dokkaebiHits===a.HealHit){
    u.dokkaebiHits=0;
    const amount=Math.floor(game.recovery(u)*a.HealMultiplier*a.HealHit/a.HitTiming.length);
    for(const ally of game.team(u))game.heal(u,ally,amount);
   }
  });
 }else if(kind==='role'){
  const [outbound,inbound]=a.ProjectileInfo.map(info=>info.Name);
  const hit=enemy=>{dmg(enemy,a.ModifierBase*conversion()/2);game.buff(enemy,a.DebuffName,u);};
  at(a.ShootTiming,()=>{
   const direction=liveAim(),start=add(add(u.position,[0,.375,0]),direction,a.ShootOffset);
   shot(outbound,start,direction,hit,(end,reason)=>{
    if(reason!=='expired')return;
    const reverse=aim(end,start,direction),toward=aim(end,target.position,reverse);
    const side=direction[2]*toward[0]-direction[0]*toward[2]<0?-90:90;
    const tangent=rotate(direction,side);
    shot(inbound,end,tangent,hit,null,{pierce:true,destination:start});
   },{pierce:true});
  });
 }else if(kind==='support'){
  const center=target.position.slice();
  at(a.HitTiming,()=>area(center,{radius:a.Radius},enemy=>dmg(enemy,a.TotalDpsMult,connect(enemy,true))));
 }else{
  module.aimUntil=a.ShootTiming;
  dash(forward.map(value=>-value));
  at(a.DashTiming,()=>{module.dash.direction=liveAim().map(value=>-value);});
  at(a.ShootTiming,()=>{
   const direction=liveAim(),start=add(add(u.position,[0,.375,0]),direction,a.Offset);
   const name=a.ProjectileInfo[0].Name,spec=u.resource.native.projectiles[name];
   const destination=target.hp>0?ground(target.position):ground(add(start,direction,projectileRange(spec)));
   const delta=add(destination,start,-1),length=Math.hypot(...delta);
   const trajectory=length?delta.map(value=>value/length):direction;
   const count=a.HitTiming.length;
   shot(name,start,trajectory,null,(point,reason)=>{
    if(reason==='wall')return;
    // The Lua field machine is separate from the cast and survives ordinary Cancel.
    a.HitTiming.forEach((time,index)=>delayedArea(time,()=>area(ground(point),
     {radius:a.MinRadius+(a.MaxRadius-a.MinRadius)*index/count},
     enemy=>dmg(enemy,skill/count,{ailment,ailmentRatio:1/count,stun:.4,stunFactor:4,continueAfterDeath:true}))));
   },{flightTime:length/spec.Speed,continueAfterDeath:true});
  });
 }
}

function invaderknight({game,u,kind,a,target,module,forward,liveAim,weapon,at,dmg,area,connect,skill,ailment,delayedArea}){
 if(kind==='basic'){
  const wave=a.AttackType==='wave',stomp=a.AttackType==='stomp';
  module.actor.graphPath=[{time:0,position:[0,0,0]}];
  module.dash={delay:wave?.1:stomp?0:a.HitTiming,duration:a.DashDuration,direction:forward,
   distance:Math.min(a.DashSpeed*a.DashDuration*.6*.5,boundsDistance(u.position,target.position)),passCharacters:wave,slide:true};
  const hitTargets=new Map(),interval=.1;
  const shape={direction:forward,radius:a.Radius,angle:a.Angle,length:a.Length,width:a.Width,fromCenter:wave};
  const hit=()=>area(add(u.position,forward,a.Offset??0),shape,enemy=>{
   const prior=hitTargets.get(enemy.id);
   if(prior&&(!wave||prior.count===3||game.time+1e-8<prior.next))return;
   const amount=dmg(enemy,a.ModifierBase/(wave?3:1),{stun:.4,stunFactor:2});
   game.drainShield(u,amount,weapon.ShieldMultiplier);
   if(!prior&&enemy.hp>0)game.buff(enemy,weapon.DebuffName,u);
   hitTargets.set(enemy.id,{count:(prior?.count??0)+1,next:game.time+interval});
  });
  at(a.HitTiming,hit);
  if(!stomp)for(let i=1;a.HitTiming+i*frame<a.ActionDuration+1e-8;i++)at(a.HitTiming+i*frame,hit);
 }else if(kind==='role'){
  let center=target.position.slice();
  at(.4,()=>{if(target.hp>0)center=target.position.slice();});
  at(a.HitTiming,()=>area(center,{radius:a.Radius},enemy=>{
   const amount=dmg(enemy,a.ModifierBase);
   game.drainShield(u,amount,weapon.ShieldMultiplier);
   dmg(enemy,game.option(u,'special').RoleDamageMultiplier,{damageType:'Melee',skipActionScale:true});
   if(enemy.hp>0){game.buff(enemy,weapon.DebuffName,u);game.buff(enemy,weapon.RoleDebuffName,u);}
  }));
 }else if(kind==='support'){
  const center=target.position.slice();
  at(a.BuffTiming,()=>game.buff(u,a.BuffName,u));
  a.HitAreaTimings.forEach((time,i)=>at(time,()=>area(center,{radius:a.Radius},enemy=>
   dmg(enemy,a.HitDpsMultipliers[i],connect(enemy,i===a.HitAreaTimings.length-1)))));
 }else{
  let center,direction=forward;
  const hits=new Set(),duration=Math.min(a.DashDuration,a.HitTiming[0]-a.DashTiming);
  module.aimUntil=a.DashTiming;
  module.actor.graphPath=[{time:0,position:[0,0,0]}];
  at(a.DashTiming,()=>{
   direction=liveAim();
   const reach=a.DashSpeed*duration*.5;
   module.dash={delay:a.DashTiming,duration,direction,slide:false,
    distance:target.hp>0?Math.min(reach,boundsDistance(u.position,target.position)):reach};
  });
  at(a.HitTiming[0],()=>{
   center=add(u.position,direction,a.Offset);
   for(const time of a.HitTiming)delayedArea(time-a.HitTiming[0],()=>area(center,{direction,length:a.Length,width:a.Length},enemy=>{
    const scale=hits.has(enemy.id)?a.SubDamageScale:a.MainDamageScale;
    hits.add(enemy.id);
    dmg(enemy,skill*scale,{ailment,ailmentRatio:scale,stun:.4,stunFactor:4,continueAfterDeath:true});
   }));
  });
 }
}

function idolcaptain({game,u,kind,a,target,seed,forward,liveAim,special,weapon,at,dmg,area,shot,connect,skill,ailment,delayedArea}){
 if(kind==='basic'){
  at(0,()=>{
   const allies=game.team(u);
   const enhanced=a.Name===game.optionById(u,320315).EnhanceActionName;
   const patient=allies.reduce((lowest,ally)=>ally.hp/ally.maxHp<lowest.hp/lowest.maxHp?ally:lowest,u);
   for(const ally of enhanced?allies:[patient]){
    game.heal(u,ally,Math.floor(ally.maxHp*(enhanced?special.LastHealRatio:special.HealRatio)));
    if(enhanced)game.buff(ally,special.BuffName,u);
   }
   if(game.time-u.passiveTime<weapon.CoolTime)return;
   u.passiveTime=game.time;
   for(const ally of allies)game.buff(ally,ally.leader?weapon.LeaderBuffName:weapon.BuffName,u);
  });
  const hit=new Set();
  const rng=new UnityRand(seed),available=a.MythProjName.slice(),fps=u.resource.native.frameRate??30;
  for(const [index,frame] of a.ShootFrame.entries()){
   const pick=rng.nextUint()%available.length,projectile=available.splice(pick,1)[0],angle=a.Angle.at(-1-index)??0;
   at(frame/fps,()=>{
   const direction=rotate(liveAim(),angle);
   const start=add(add(u.position,[0,.375,0]),direction,.5);
   const spec=u.resource.native.projectiles[projectile];
   shot(projectile,start,direction,enemy=>{
    const primary=a.MainDamageScale??1;
    const scale=hit.has(enemy.id)?(1-primary)/(a.ShootFrame.length-1):primary;
    hit.add(enemy.id);
    // ManualSoundWave uses ProjectileSpec.AttackModifier with CalculateAttackModifier.
    dmg(enemy,spec.AtkModifier*scale,{useRawAttack:true,stun:.4,stunFactor:spec.StunFactor??0});
   });
   });
  }
 }else if(kind==='support'){
  const center=target.position.slice();
  at(a.BuffTiming,()=>{
   for(const ally of game.team(u))game.buff(ally,a.MythBuffName,u);
   area(center,{radius:a.DamageRadius},enemy=>dmg(enemy,a.TotalDpsMult??a.MythDpsMultiplier,connect(enemy,true)));
  });
 }else if(kind==='cwp'){
  at(a.SpineEventFrame.at(-1)/30,()=>{
   const center=u.position.slice(),arc={radius:a.Radius,angle:a.Angle,direction:forward};
   const inside=enemy=>overlapsArea(enemy.position,center,arc);
   const targets=game.enemies(u).filter(inside)
    .sort((a,b)=>distance(a.position,center)-distance(b.position,center)).slice(0,a.LimitTarget);
   const hit=enemy=>{if(u.hp>0&&enemy.hp>0&&inside(enemy))dmg(enemy,skill,{ailment,stun:.5,stunFactor:2});};
   targets.forEach((enemy,index)=>{
    if(index===0)hit(enemy);else delayedArea(index*a.DamageTerm,()=>hit(enemy));
   });
  });
 }
}

function fallenqueen({game,u,kind,a,target,module,liveAim,weapon,at,dmg,area,shot,connect,skill,ailment,delayedArea}){
 if(kind==='basic'){
  // The native dash direction is set only from a non-AI stick input.
  module.actor.graphPath=[{time:0,position:[0,0,0]}];
  a.ShootTiming.forEach((time,index)=>at(time,()=>{
   const radial=a.AttackType==='proj';
   const facing=liveAim();
   const offset=radial?rotate(facing,index*360/a.ShootTiming.length):facing;
   const start=add(add(u.position,[0,.375,0]),offset,a.ShootOffset);
   const direction=radial&&target.hp>0?aim(start,target.position,facing):facing;
   shot(a.MythProjectileInfo[0].Name,start,direction,enemy=>{
    dmg(enemy,a.ModifierBase/a.ShootTiming.length,radial?{}:{stun:.4,stunFactor:2});
   });
  }));
 }else if(kind==='role'){
  let center,direction;
  at(a.AttackTiming,()=>{
   direction=liveAim();
   center=add(u.position,direction,Math.max(0,Math.min(boundsDistance(u.position,target.position)-.75,2)));
  });
  at(a.AttackTiming+.15,()=>area(center,{radius:a.Radius,angle:a.Angle,direction},enemy=>{
   dmg(enemy,a.ModifierBase*(1+weapon.RoleDamageMultiplier));
   const resisted=!game.buff(enemy,weapon.DebuffName,u);
   if(!resisted&&!game.hasBuff(enemy,weapon.DebuffName))return;
   const base=game.optionById(u,310515);
   dmg(enemy,resisted?weapon.ResistAttackModifier:weapon.AttackModifier,
    {damageType:base.BaseDamageType,ailment:resisted?null:{kind:base.Ailment,gauge:base.AilmentGauge},skipActionScale:true});
  }));
 }else if(kind==='support'){
  const center=target.position.slice();
  a.HitTiming.forEach((time,index)=>at(time,()=>area(center,{radius:a.Radius},enemy=>
   dmg(enemy,a.TotalDpsMult/a.HitTiming.length,connect(enemy,index===a.HitTiming.length-1)))));
 }else{
  module.aimUntil=a.ShootTiming;
  at(a.ShootTiming,()=>{
   const direction=liveAim(),origin=u.position.slice();
   shot(a.MythProjectileInfo[0].Name,add(add(origin,[0,.375,0]),direction,a.ShootOffset),direction,enemy=>{
    dmg(enemy,skill*a.MainDamageScale,{ailment,ailmentRatio:a.MainDamageScale,stun:.4,stunFactor:2});
   });
   const contacts=new Map(),seconds=a.ReduceTiming+a.ReduceDuration;
   const scale=(1-a.MainDamageScale)/a.MaxHit;
   for(let i=1;i<=Math.ceil(seconds/frame);i++)delayedArea(a.HitDelay+i*frame,()=>{
    const time=i*frame,expand=a.BaseLength+(a.MaxLength-a.BaseLength)*clamp(time/a.ExpandDuration);
    const retract=a.MaxLength*clamp((time-a.ReduceTiming)/a.ReduceDuration);
    if(expand<=retract)return;
    area(add(origin,direction,retract),{direction,length:expand-retract,width:a.Width,fromCenter:true},enemy=>{
     const contact=contacts.get(enemy.id)??{count:0,next:0};
     if(contact.count>=a.MaxHit||contact.next>time+1e-8)return;
     contacts.set(enemy.id,{count:contact.count+1,next:time+a.DamageTerm});
     dmg(enemy,skill*scale,{ailment,ailmentRatio:scale,stun:.4,stunFactor:2});
    });
   });
  });
 }
}

function legendaryhero({game,u,kind,a,target,module,forward,liveAim,special,weapon,at,dmg,area,shot,dash,connect,skill,ailment}){
 if(kind==='basic'){
  const modifier=a.ModifierBase*(1+weapon.ManualDpsMultiplier);
  if(a.AttackType==='throw'){
   at(a.CanMoveTiming,()=>{if(u.action?.source===a)u.action.controlsMovement=false;});
   at(a.ShootTiming,()=>{
    const direction=liveAim(),name=a.ThrowProjectileInfo[0].Name;
    const spec=u.resource.native.projectiles[name];
    const range=projectileRange(spec),maxHits=weapon.ShieldHitCount??3;
    function throwShield(start,direction,remaining,previous){
     shot(name,start,direction,(enemy,point)=>{
      dmg(enemy,modifier,{stun:.4,stunFactor:2});
      if(weapon.ManualDamageModifier)dmg(enemy,weapon.ManualDamageModifier,{damageType:'Melee',skipActionScale:true,passive:true});
      if(remaining===maxHits&&special.ThrowDefenceBuffName){
       for(const ally of game.team(u))game.buff(ally,special.ThrowDefenceBuffName,u);
      }
      const dps=game.aggroDps(u);
      game.addAggro(u,enemy,dps===0?1:dps*(a.AggroMultiplier-a.ModifierBase),true);
      if(remaining<=1)return;
      const next=game.enemies(u).filter(other=>other!==enemy)
       .map(other=>({other,gap:pointToCharacterXZ(point,other.position)}))
       .filter(({gap})=>gap<=range).sort((x,y)=>x.gap-y.gap)[0]?.other;
      if(next)throwShield(point,aim(point,next.position,direction),remaining-1,enemy.id);
     },null,{ignore:previous});
    }
    const offset=u.team===0?.5:1;
    throwShield(add(add(u.position,[0,.375,0]),direction,offset),direction,maxHits);
   });
  }else if(a.AttackType==='slash'){
   at(a.ShootTiming,()=>shot(a.SlashProjectileInfo[0].Name,add(u.position,[0,.375,0]),liveAim(),enemy=>{dmg(enemy,modifier,{stun:.4,stunFactor:2});}));
  }else{
   dash(forward,true);
   const contacts=new Map(),scale=1+a.SizeMultiplier;
   const shape=a.AttackType==='thrust'?{direction:forward,length:a.Length*scale,width:a.Width*scale,fromCenter:true}:{radius:a.Radius*scale};
   for(let i=0;i*frame<a.ActionDuration-a.DashTiming;i++)at(a.DashTiming+i*frame,()=>
    area(u.position,shape,enemy=>{
     const contact=contacts.get(enemy.id)??{count:0,next:0};
     if(contact.count>=2||contact.next>game.time+1e-8)return;
     contacts.set(enemy.id,{count:contact.count+1,next:game.time+.12});
     dmg(enemy,modifier/2,{stun:.4,stunFactor:2});
    }));
  }
 }else if(kind==='role'){
  let direction=forward;
  module.aimUntil=a.DashTiming;
  dash(forward,true);
  at(0,()=>game.buff(u,a.BuffName,u));
  at(a.DashTiming,()=>{direction=liveAim();dash(direction,target.hp>0);});
  at(a.HitTiming,()=>area(u.position,{direction,length:a.Length,width:a.Width,fromCenter:true},enemy=>{
   const amount=dmg(enemy,a.ModifierBase*(1+a.RoleDpsMultiplier),{stun:.4,stunFactor:2});
   if(amount)game.drainShield(u,amount,a.ShieldMultiplier);
  }));
 }else if(kind==='support'){
  const count=a.HitTiming.length;
  a.HitTiming.forEach((time,index)=>at(time,()=>{
   const direction=liveAim();
   shot(a.ProjectileInfo[0].Name,add(add(u.position,[0,.375,0]),direction,.5),direction,enemy=>{
    dmg(enemy,a.TotalDpsMult/count,connect(enemy,index===count-1));
   });
  }));
 }else{
  module.aimUntil=a.ActionDuration;
  at(a.ActionDuration,()=>{
   const center=target.hp>0&&distance(u.position,target.position)<=a.AttackRange?target.position.slice():add(u.position,liveAim(),a.AttackRange);
   const changed=new Set(),rest=(1-a.MainDamageScale)/(a.HitTiming.length-1);
   for(const time of a.HitTiming)game.schedule(game.time+time,()=>{
    if(game.state!=='running')return;
    area(center,{radius:a.Radius},enemy=>{
     const scale=changed.has(enemy.id)?rest:a.MainDamageScale;
     changed.add(enemy.id);
     dmg(enemy,skill*scale,{ailment,ailmentRatio:scale,stun:.4,stunFactor:4,continueAfterDeath:true});
    });
   });
  });
 }
}

function fireharpy({game,u,kind,a,target,module,forward,liveAim,special,weapon,at,dmg,area,dash,connect,skill,ailment,delayedArea}){
 const hit=(enemy,modifier,extra)=>{
  if(dmg(enemy,modifier,extra)>0&&enemy.hp>0&&game.rng.nextFloat()<weapon.Probability){
   dmg(enemy,weapon.DpsMultiplier,{damageType:weapon.BaseDamageType??'Melee',skipActionScale:true});
   game.buff(enemy,weapon.DebuffName,u);
  }
 };
 if(kind==='basic'){
  const role=game.roleAction(u),rate=game.hasBuff(u,role.BuffName)?1+role.AttackSpeedScale:1;
  module.actor.end=a.ActionDuration/rate;
  for(const clip of module.actor.clips??[]){clip.start/=rate;if(Number.isFinite(clip.end))clip.end/=rate;clip.speed*=rate;}
  const duration=a.DashDuration/rate,speed=a.DashSpeed*(a.DashMultiplier??1)*rate*.6;
  module.dash={direction:forward,delay:a.DashTiming/rate,duration,
   distance:Math.min(boundsDistance(u.position,target.position),speed*duration/2),slide:false};
  module.actor.graphPath=[{time:0,position:[0,0,0]}];
  for(const [index,time] of a.HitTiming.entries())at(time/rate,()=>{
   const direction=liveAim(),radius=a.Radius*(a.RadiusMultiplier??1),center=add(u.position,direction,a.Offset);
   area(center,{radius},enemy=>{
    const boost=1+weapon.ManualDamageMultiplier+(enemy.hero.spec.ElementalType==='Fire'?0:weapon.ElementalMultiplier);
    hit(enemy,a.ModifierBase*boost/a.HitTiming.length,{stun:index===a.HitTiming.length-1?.4:0,stunFactor:2});
    game.buff(u,special.ManualBuffName,u);
   });
  });
 }else if(kind==='role'){
  const movement=game.optionById(u,310419);
  const direction=facingVectors[u.facing];
  module.actor.graphPath=[{time:0,position:[0,0,0]}];
  module.dash={direction,delay:movement.DashTiming,duration:movement.DashDuration,distance:movement.DashSpeed*.6*movement.DashDuration/2,slide:false};
  at(0,()=>{game.buff(u,a.BuffName,u);game.buff(u,special.RoleBuffName,u);});
 }else if(kind==='support'){
  at(a.HitTiming,()=>{hit(target,a.TotalDpsMult,connect(target,true));for(const member of game.team(u))game.buff(member,a.BuffName,u);});
 }else{
  module.aimUntil=a.ActionDuration;
  at(a.ActionDuration,()=>{
   const center=u.position.slice(),direction=liveAim(),contacts=new Map();
   const secondary=(1-a.MainDamageScale)/Math.floor(a.HitDuration/a.DamageTerm);
   for(let i=1;i*frame<=a.HitDuration+1e-8;i++)delayedArea(i*frame,()=>{
    const length=a.Length*Math.min(1,i*frame/a.ExpandDuration);
    area(center,{direction,length,width:a.Width,fromCenter:true},enemy=>{
     const ready=contacts.get(enemy.id);
     if(ready>game.time+1e-8)return;
     const scale=ready==null?a.MainDamageScale:secondary;
     contacts.set(enemy.id,game.time+a.DamageTerm);
     hit(enemy,skill*scale,{ailment,ailmentRatio:scale,stun:.4,stunFactor:2,continueAfterDeath:true});
    });
   });
  });
 }
}

function sunyeo({game,u,kind,a,target,module,forward,origin,liveAim,weapon,at,dmg,area,shot,dash,connect,skill,ailment,delayedArea}){
 const baseSpecial=game.optionById(u,320596);
 if(kind==='basic'){
  module.aimUntil=a.ShootTiming;
  module.movementRelease=true;
  const bonus=a.StaminaPerAction===0;
  const name=bonus?a.ProjectileInfo[0].Name:(a.MythProjectileInfo??a.ProjectileInfo)[0].Name;
  const projectile=u.resource.native.projectiles[name];
  dash(forward.map(value=>-value));
  at(a.ShootTiming,()=>{
   const direction=liveAim();
   module.dash.direction=direction.map(value=>-value);
   if(bonus){
    for(const [key,buff] of u.buffs)if(buff.name===baseSpecial.RoleBuffName)u.buffs.delete(key);
    game.buff(u,weapon.RoleHitBuffName,u);
   }
   const launchFacing=Math.abs(direction[0])>=Math.abs(direction[2])?(direction[0]<0?'left':'right'):(direction[2]<0?'down':'up');
   const side=launchFacing==='left'||launchFacing==='right';
   const offset=bonus?(side?0:-.4):dabinAimOffsets[launchFacing].shoot[2];
   const muzzle=aim([0,0,0],add(direction,[-direction[2],0,direction[0]],offset),direction);
   const launch=add(add(u.position,[0,.375,0]),muzzle,bonus ? .9 : a.ShootOffset);
   const modifier=Math.max(a.ActionDuration,game.roster.battleConstants.staminaBreakTime)+u.staminaMax/game.roster.battleConstants.staminaRefillPerSecond;
   let primary;
   shot(name,launch,direction,enemy=>{primary=enemy;return true;},(contact,reason)=>{
    if(reason==='expired'&&!bonus)return;
    const radius=projectile.ExplosionRadius+(a.ExpandRadius??0);
    area(ground(contact),{radius},enemy=>{
     const impact=bonus?(enemy===primary?a.ModifierBase:a.ExplosionModifier):modifier*(game.hasBuff(u,weapon.RoleHitBuffName)?1+weapon.DamageModifier:1);
     dmg(enemy,impact,{stun:.4,stunFactor:2});
     if(!bonus)game.buff(enemy,weapon.DebuffName,u);
    });
   });
  });
 }else if(kind==='role'){
  at(a.ActionDuration,()=>game.buff(u,baseSpecial.RoleBuffName,u));
 }else if(kind==='support'){
  const hit=new Set();let direction=forward;
  dash(forward.map(value=>-value));
  module.dash.distance=a.DashSpeed*a.DashDuration/2;
  module.aimUntil=a.ShootTiming;
  at(a.ShootTiming,()=>{direction=liveAim();module.dash.direction=direction.map(value=>-value);});
  for(let i=0;i*frame<=a.AttackDuration+1e-8;i++)at(a.ShootTiming+i*frame,()=>{
   area(origin,{direction,length:a.Length,width:a.Width,fromCenter:true},enemy=>{
    if(hit.has(enemy.id))return;
    hit.add(enemy.id);dmg(enemy,a.TotalDpsMult,connect(enemy,true));
   });
  });
  at(a.BuffTiming,()=>{for(const member of game.team(u))game.buff(member,a.BuffName,u);});
 }else{
  module.aimUntil=a.ShootTiming;
  let direction=forward;
  at(a.ShootTiming,()=>{direction=liveAim();});
  at(a.FieldTiming,()=>{
   const center=target.hp>0&&distance(u.position,target.position)<=a.SearchRange?target.position.slice():add(u.position,direction,a.SearchRange);
   const rest=(1-a.MainScale)/(a.HitTiming.length-1);
   a.HitTiming.forEach((time,index)=>delayedArea(time,()=>{
    const scale=index===0?a.MainScale:rest;
    area(center,{radius:a.Radius},enemy=>dmg(enemy,skill*scale,{ailment,ailmentRatio:scale,stun:.4,stunFactor:2,continueAfterDeath:true}));
   }));
  });
 }
}

function villainredhood({game,u,kind,a,target,module,options,liveAim,at,dmg,area,shot,connect,skill,ailment,delayedArea}){
 const native=u.resource.native;
 const equipment=native.weapons[options.weapon??u.hero.profile.weaponByAppearance[u.hero.spec.Name]];
 const offset=equipment.shootOffset;
 const muzzle=direction=>add(add(u.position,[0,.375,0]),direction,offset);
 if(kind==='basic'){
  const source=native.actions[a.Name],extra=game.optionById(u,source.OptionId),myth=game.optionById(u,source.ManualMythOptionId);
  const rounds=equipment.magazineSize,cost=u.staminaMax/rounds,last=u.stamina<=cost+1e-6;
  const enhanced=!last&&game.time>=(u.launcherEnhancedAt??0);
  const coefficient=((rounds-1)*.25+Math.max(.25,game.roster.battleConstants.staminaBreakTime)+
   u.staminaMax/game.roster.battleConstants.staminaRefillPerSecond)/(rounds-1+native.projectiles[source.SuperProjectileName].AtkModifier);
  module.actor.end=.25;module.staminaCost=cost;module.movementRelease=true;
  const shoot=(name,modifier,direction)=>{
   const spec=native.projectiles[name];
   shot(name,muzzle(direction),direction,null,point=>area(point,{radius:spec.ExplosionRadius},enemy=>
    dmg(enemy,modifier,{damageType:'Projectile'})));
  };
  at(0,()=>{
   const dir=liveAim(),name=last?source.SuperProjectileName:myth.ProjectileName;
   shoot(name,coefficient*native.projectiles[name].AtkModifier,dir);
   if(enhanced){
    const option=game.optionById(u,source.EnhancedCwpMythOptionId)??extra;
    shoot(extra.ProjectileName,option.DpsMultiplier,dir);
    u.launcherEnhancedAt=game.time+3;
   }
  });
 }else if(kind==='support'){
  const p=native.projectiles[a.ProjectileInfo[0].Name],position=target.position.slice();
  const direct=aim(u.position,position,liveAim());
  const spin=native.plans.find(plan=>plan.action===a.Name).spin;
  const angle=Math.min(spin,Math.min(distance(u.position,position)/p.Speed,p.Lifetime)*p.HomingAngularSpeed/2);
  at(0,()=>{
   const direction=rotate(direct,angle);
   let point=u.position.slice(),heading=direction,elapsed=0;
   for(let step=0;step<Math.ceil(5/frame);step++){
    if(distance(point,position)<=p.Speed*frame)break;
    const toward=aim(point,position,heading);
    const turn=Math.atan2(heading[2]*toward[0]-heading[0]*toward[2],heading[0]*toward[0]+heading[2]*toward[2])*180/Math.PI;
    const max=p.HomingAngularSpeed*frame;
    heading=rotate(heading,Math.min(max,Math.max(-max,turn)));
    point=add(point,heading,p.Speed*frame);elapsed+=frame;
   }
   delayedArea(elapsed+frame,()=>area(position,{radius:p.ExplosionRadius},enemy=>
    dmg(enemy,a.TotalDpsMult,connect(enemy,true))));
  });
 }else if(kind==='cwp'){
  const p=native.projectiles[a.ProjectileName],visited=new Set();
  at(a.PrepareDuration,()=>{
   const direction=liveAim();
   const grenade=(start,heading,remaining,redirected=false)=>{
    shot(a.ProjectileName,start,heading,(enemy,point)=>{
     visited.add(enemy.id);
     area(point,{radius:p.ExplosionRadius},body=>{
      const scale=body===enemy?a.MainDamageScale:a.SubDamageScale;
      dmg(body,skill*scale,{damageType:'Projectile',ailment,ailmentRatio:scale});
     });
     if(!remaining)return;
     const next=game.enemies(u).filter(body=>!visited.has(body.id)&&overlapsArea(body.position,point,{radius:a.RefreshDistance}))
      .sort((x,y)=>distance(x.position,point)-distance(y.position,point))[0];
     if(next)delayedArea(a.RefreshDuration,()=>grenade(point,aim(point,next.position,heading),remaining-1,true));
    },null,{ignores:visited,...(redirected?{speed:a.RefreshSpeed,overrideLifetime:a.RefreshDistance/a.RefreshSpeed}:{})});
   };
   grenade(muzzle(direction),direction,a.LimitGuide);
  });
 }
}

function forestelf({game,u,kind,a,target,module,forward,liveAim,weapon,at,dmg,area,shot,connect,skill,ailment,delayedArea}){
 const backward=forward.map(value=>-value);
 const {projectiles}=u.resource.native;
 if(kind==='basic'){
  const first=a.AttackType==='tumbling';
  module.movementRelease=!first;
  if(first){
   const reach=Math.min(a.DashSpeed*a.DashDuration/2,Math.max(a.DashPivotDist-distance(u.position,target.position),0))*.6;
   module.dash={delay:a.DashTiming,duration:a.DashDuration,direction:backward,distance:reach,slide:false};
   module.actor.graphPath=[{time:0,position:[0,0,0]}];
  }
  const base=projectiles[a.ProjectileInfo[0].Name],firstArrow=first?weapon.ProjectileInfo[0].Name:base.Name;
  function ricochet(point,previous,remaining){
   if(remaining<=0||u.hp<=0)return;
   const next=game.enemies(u).filter(enemy=>enemy!==previous&&pointToCharacterXZ(point,enemy.position)<=weapon.ReflectRange)
    .sort((left,right)=>pointToCharacterXZ(point,left.position)-pointToCharacterXZ(point,right.position))[0];
   if(!next)return;
   shot(weapon.ProjectileInfo[1].Name,point,aim(point,next.position,forward),(enemy,contact)=>{
    dmg(enemy,a.ModifierBase);
    ricochet(contact,enemy,remaining-1);
    return true;
   },null,{ignore:previous.id});
  }
  at(a.ShootTiming,()=>shot(firstArrow,u.position.slice(),first?liveAim():forward,(enemy,point)=>{
   area(point,{radius:base.ExplosionRadius},other=>dmg(other,a.ModifierBase));
   if(first){
    game.buff(u,weapon.BuffName,u);
    ricochet(point,enemy,weapon.MaxReflectCount);
   }
   return true;
  },(point,why)=>{if(why!=='target')area(point,{radius:base.ExplosionRadius},enemy=>dmg(enemy,a.ModifierBase));}));
 }else if(kind==='support'){
  at(a.ShootTiming,()=>shot(a.ProjectileInfo[0].Name,u.position.slice(),liveAim(),
   enemy=>{dmg(enemy,a.TotalDpsMult,connect(enemy,true));},null,{pierce:true,ignoreWalls:true}));
 }else if(kind==='cwp'){
  module.dash={delay:a.DashTiming,duration:a.DashDuration,direction:backward,distance:a.DashSpeed*.6*a.DashDuration/2,slide:false};
  module.actor.graphPath=[{time:0,position:[0,0,0]}];
  const count=a.HitTiming.length;
  at(a.ShootTiming,()=>shot(a.ProjectileInfo[0].Name,u.position.slice(),liveAim(),null,point=>{
   for(const timing of a.HitTiming)delayedArea(timing,()=>area(ground(point),{radius:a.Radius},
    enemy=>dmg(enemy,skill/count,{ailment,ailmentRatio:1/count,stun:.4,stunFactor:4,continueAfterDeath:true})));
  },{continueAfterDeath:true}));
 }
}

function summerandroid({game,u,kind,a,target,module,forward,liveAim,special,weapon,at,dmg,area,shot,connect,skill,ailment,delayedArea}){
 const {native}=u.resource;
 if(kind==='basic'||kind==='role'){
  const role=kind==='role',name=a.ProjectileInfo[0].Name;
  const mark=game.buffSpec(u,weapon.LastTargetBuffName);
  const marked=enemy=>enemy.buffs.get(mark.BuffGroup)?.senderId===u.id;
  const homing=role&&target.id!=null&&marked(target);
  module.actor.end=a.ActionDuration;module.movementRelease=true;
  if(module.tracks&&kind==='basic')module.tracks=module.tracks.filter(track=>(track.link?.delay??0)<a.ActionDuration-1e-8);
  at(a.ShootTiming,()=>{
   const direction=liveAim(),offset=native.weapons[u.hero.profile.weaponByAppearance[u.hero.spec.Name]].shootOffset;
   shot(name,add(u.position,direction,offset),direction,null,point=>{
    let first=true;
    area(point,{radius:native.projectiles[name].ExplosionRadius},enemy=>{
     const bonus=role&&marked(enemy);
     if(!role&&first){
      if(!marked(enemy)){
       const previous=game.get(u.summerAndroidMarked);
       if(previous&&marked(previous))previous.buffs.delete(mark.BuffGroup);
       game.buff(enemy,mark.Name,u);u.summerAndroidMarked=enemy.id;
      }
      first=false;
     }
     dmg(enemy,a.ModifierBase+(bonus?weapon.RoleAdditionalModifier:0),{stun:.4,stunFactor:2});
     game.buff(u,role?special.RoleBuffName:special.ManualBuffName,u);
     if(bonus)enemy.buffs.delete(mark.BuffGroup);
     if(!role)game.buff(u,weapon.BuffName,u);
    });
   },{destination:homing?()=>target.hp>0?target.position:null:null});
  });
 }else if(kind==='support'){
  const name=a.ProjectileInfo[0].Name,projectile=native.projectiles[name];
  at(a.ShootTiming,()=>shot(name,add(u.position,forward,.8),forward,enemy=>enemy===target,point=>{
   area(point,{radius:projectile.ExplosionRadius},enemy=>dmg(enemy,a.TotalDpsMult,connect(enemy,true)));
   for(const ally of game.team(u))game.buff(ally,a.BuffName,u);
  },{pierce:true}));
 }else if(kind==='cwp'){
  module.actor.end=a.ActionDuration;
  const count=a.ShootTiming.length;
  at(a.DeployTiming,()=>{
   const base=u.position.slice();
   let last;
   for(const timing of a.ShootTiming){
    let point;
    delayedArea(timing+a.HitDelay-.2,()=>{
     const next=game.enemies(u).filter(enemy=>pointToCharacterXZ(base,enemy.position)<=a.AttackRange)
      .sort((left,right)=>pointToCharacterXZ(base,left.position)-pointToCharacterXZ(base,right.position))[0];
     if(next)point=ground(next.position);
     else{
      const direction=last?aim(base,last,forward):rotate([1,0,0],game.rng.nextFloat()*360);
      point=add(base,rotate(direction,90+game.rng.nextFloat()*180),1.5+game.rng.nextFloat()*(a.AttackRange-1.5));
     }
     last=point;
    });
    delayedArea(timing+a.HitDelay,()=>area(point,{radius:a.Radius},enemy=>
     dmg(enemy,skill/count,{ailment,ailmentRatio:1/count,stun:.4,stunFactor:4,continueAfterDeath:true})));
   }
  });
 }
}

function succubusnoble({game,u,kind,a,target,module,options,weapon,origin,forward,liveAim,at,dmg,area,shot,connect,skill,ailment,delayedArea}){
 if(kind==='basic'){
  const charge=options.chargeDuration,level=charge>=a.ChargeDurations[1]?2:1;
  const manual=game.optionById(u,20350350),enhanced=game.hasBuff(u,manual.RoleBuffName);
  const row=(enhanced?manual.CwpProjectileInfo:weapon.ProjectileInfo)[level-1];
  const rule=u.resource.native.plans.find(plan=>plan.action===a.Name).nativeCharge;
  module.actor.end=charge+a.AttackDuration;module.movementRelease=true;
  module.actor.graphPath=[{time:0,position:[0,0,0]}];
  module.dash={delay:charge,duration:rule.dashDuration,direction:forward,
   distance:Math.min(rule.dashSpeedPerLevel*level*.6*rule.dashDuration*.5,Math.max(0,boundsDistance(origin,target.position)-rule.stopOffset)),slide:false};
  at(charge,()=>{
   if(u.action?.source===a)u.action.controlsMovement=true;
   const direction=liveAim(),start=add(add(u.position,[0,.375,0]),direction,rule.projectileOriginOffset+row.Offset);
   const modifier=(Math.min(charge,a.MaxChargeDuration)+a.AttackDuration)*(enhanced?1+manual.ManualDamageModifier:1);
   for(const [key,buff] of u.buffs)if([manual.RoleBuffName,weapon.BuffName].includes(buff.name))u.buffs.delete(key);
   shot(row.Name,start,direction,enemy=>{
    const amount=dmg(enemy,modifier,{stun:.4,stunFactor:2});
    if(amount)game.heal(u,u,amount*weapon.HealModifier);
   });
  });
 }else if(kind==='support'){
  at(a.CalcStartTiming,()=>{
   if(a.BuffTarget==='Self')game.buff(u,a.BuffName,u);
   area(target.position,{radius:a.DamageRadius},enemy=>dmg(enemy,a.TotalDpsMult,connect(enemy,true)));
  });
 }else if(kind==='cwp'){
  const hits=new Map(),sub=(1-a.MainDamageScale)/(a.MaxHits-1);
  const impact=(enemy,scale)=>dmg(enemy,skill*scale,{ailment,ailmentRatio:scale,stun:.4,stunFactor:4});
  at(0,()=>{
   area(origin,{radius:a.CastRadius},enemy=>{hits.set(enemy.id,1);impact(enemy,sub);});
   for(let index=0;index<a.Limit;index++){
    const point=add(origin,forward,a.Offset+index*a.Distance),begin=a.AttackTiming+index*a.DelayTerm;
    const perSpike=new Map();
    for(let step=0;step*frame<=a.ExplosionDuration;step++){
     const time=begin+step*frame;
     delayedArea(time,()=>area(point,{radius:a.Radius},enemy=>{
      const count=hits.get(enemy.id)??0;
      if(count>=a.MaxHits||time+1e-8<(perSpike.get(enemy.id)??-Infinity))return;
      perSpike.set(enemy.id,time+a.DamageTerm);hits.set(enemy.id,count+1);
      impact(enemy,count===0?a.MainDamageScale:sub);
     }));
    }
   }
  });
 }
}

const actions={invaderknight,dokkaebi,idolcaptain,fallenqueen,legendaryhero,fireharpy,sunyeo,villainredhood,succubusnoble,forestelf,summerandroid};
