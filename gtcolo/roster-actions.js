import {facingVectors,resolveFacing} from '/gtlibrary/gtfx/targeting.js';
import {UnityRand} from '/gtlibrary/gtfx/native-random.js';
import {stepHomingProjectile} from '/gtlibrary/gtfx/native-projectile.js';
import {dabinAimOffsets,stunFactors} from './native-combat-resources.js';
import {boundsDistance,boundsDistanceOnRay,boundsDistanceXZ,characterSize,dashAttackReach,dashDurationUntilWall,overlapsArea,overlapsGraphArea,pointToCharacterXZ,shortDashPath,sortCylinderHits,sweepProjectile} from './movement.js';

const frame=1/60;
// ManualGrenadeLauncherBattleAction sets the discrete stamina cost directly.
export const arabelleStaminaCost=Math.fround(16.667);
const add=(a,b,k=1)=>a.map((value,i)=>value+b[i]*k);
const normalize=vector=>{
 const length=Math.hypot(...vector);
 return length>1e-5?vector.map(value=>value/length):[0,0,0];
};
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
const ground=(game,[x,,z])=>[x,game.arenaHeightAt(x,z),z];
const center=([x,y,z])=>[x,y+.375,z];
const projectileRange=spec=>spec.Speed*spec.Lifetime+(spec.Accel??0)*spec.Lifetime**2/2;
const defaultSearchRange=7;
const comboWeaponUsers=new Set(['dokkaebi','invaderknight','fallenqueen','legendaryhero','fireharpy','sunyeo']);

function biancaWeaponIntersects(u,target,action,facing){
 const length=action.Offset+action.Distance*(action.Limit-1)+action.Radius;
 const width=2*Math.sqrt(action.Radius**2-(action.Distance/2)**2);
 return overlapsGraphArea(target.position,center(u.position),{type:'RotatableCube',IsCenterToSide:true},
  facingVectors[facing],[length,characterSize[1],width]);
}

export function biancaWeaponFacing(game,u,action){
 const enemies=game.enemies(u);
 if(enemies.some(enemy=>biancaWeaponIntersects(u,enemy,action,u.facing)))return u.facing;
 const clockwise=['right','front','left','back'],start=clockwise.indexOf(u.facing);
 let best=u.facing,bestDistances=[];
 for(let turn=1;turn<clockwise.length;turn++){
  const facing=clockwise[(start+turn)%clockwise.length];
  const distances=enemies.filter(enemy=>biancaWeaponIntersects(u,enemy,action,facing))
   .map(enemy=>distance(u.position,enemy.position)).sort((a,b)=>a-b);
  if(distances.length>bestDistances.length||distances.length===bestDistances.length&&
   (distances[0]<bestDistances[0]||distances[0]===bestDistances[0]&&distances[1]<bestDistances[1])){
   best=facing;bestDistances=distances;
  }
 }
 return best;
}

export function selectRosterActionTarget(game,u,kind,action,locked){
 const key=u.hero.key;
 if(kind==='role'&&key==='summerandroid'){
  const name=game.option(u,'cwp').LastTargetBuffName;
  const marked=game.enemies(u).find(enemy=>game.hasBuff(enemy,name));
  if(marked)return marked;
 }
 if(kind==='role'&&key==='summerrie'){
  const enemies=game.enemies(u).filter(enemy=>boundsDistance(u.position,enemy.position)<=7);
  return enemies.find(enemy=>enemy.leader)??enemies.sort((a,b)=>distance(u.position,b.position)-distance(u.position,a.position))[0];
 }
 if(kind==='cwp'&&key==='dokkaebi'&&!(game.manual&&u.team===0)){
  // ManualDokkaebi uses LuaPersistentBaseAction with no ComboTarget.
  // The active normal's melee fallback uses the AI lock. Otherwise the Lua
  // helper uses Field.GetFieldObjectsInCylinder and its ordered candidates.
  if(u.action?.kind==='basic')return locked;
  const origin=center(u.position),area={type:'Cylinder',Radius:action.SearchRange,Height:characterSize[1]};
  return game.enemies(u).filter(enemy=>overlapsGraphArea(enemy.position,origin,area))
   .sort((left,right)=>pointToCharacterXZ(origin,left.position)-pointToCharacterXZ(origin,right.position)||
    Math.hypot(...add(left.position,u.position,-1))-Math.hypot(...add(right.position,u.position,-1)))[0];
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
 if(key==='legendaryhero'){
  const origin=center(u.position),shape={type:'Cylinder',Radius:range,Height:characterSize[1]};
  return sortCylinderHits(game.enemies(u).filter(enemy=>overlapsGraphArea(enemy.position,origin,shape)),origin)[0];
 }
 return game.enemies(u).filter(enemy=>overlapsArea(enemy.position,u.position,{radius:range}))
  .sort((a,b)=>distance(u.position,a.position)-distance(u.position,b.position))[0];
}

export function canUseRosterAction(game,u,target,kind,action){
 const key=u.hero.key,projectiles=u.resource.native.projectiles;
 // Lua battle_init.lua supplies the distance scale for the new Lua actions.
 const hittableScale=.8;
 const gap=boundsDistance(u.position,target.position);
 const dashReach=(duration,speed)=>dashAttackReach(u,target,game.enemies(u),duration*speed*(game.manual&&u.team===0?1:.6)/2);
 const gapXZ=boundsDistanceXZ(u.position,target.position);
 if(kind==='basic'){
  if(key==='summerandroid'||key==='forestelf')return gapXZ<=projectileRange(projectiles[action.ProjectileInfo[0].Name])*hittableScale;
  if(key==='villainredhood'){
   const myth=game.optionById(u,action.ManualMythOptionId);
   return distance(u.position,target.position)<=projectileRange(projectiles[myth.ProjectileName]);
  }
  if(key==='succubusnoble')return distance(u.position,target.position)<=chargeActionRange(game,u);
  if(key==='invaderknight')return gapXZ<=dashReach(action.DashDuration,action.DashSpeed)+(action.AttackType==='wave'?action.Length*.4:action.Radius*hittableScale);
  if(key==='fallenqueen')return gapXZ<=action.SearchRange*hittableScale;
  // Blossom expands the hit area after the Lua action caches its AI trigger distance.
  if(key==='dokkaebi')return gapXZ<=u.resource.native.actions[action.Name].Radius*hittableScale;
  if(key==='idolcaptain'){
   const offset=add(target.position,u.position,-1),length=Math.hypot(...offset);
   const direction=length>1e-5?offset.map(value=>value/length):[0,0,0];
   return boundsDistanceOnRay(u.position,target.position,direction)<=projectileRange(projectiles[action.MythProjName[0]]);
  }
  if(key==='fireharpy')return gapXZ<=dashReach(action.DashDuration,action.DashSpeed*(action.DashMultiplier??1))+action.Offset+action.Radius*(action.RadiusMultiplier??1)*hittableScale;
  if(key==='sunyeo')return gapXZ<=action.SearchRange*hittableScale;
  if(key==='legendaryhero'){
   const proj=action.ThrowProjectileInfo?.[0]??action.SlashProjectileInfo?.[0];
   if(proj)return gapXZ<=projectileRange(projectiles[proj.Name])*hittableScale;
   const reach=action.AttackType==='thrust'?action.Length:action.Radius;
   return gapXZ<=dashReach(action.DashDuration,action.DashSpeed*(1+(action.DashMultiplier??0)))+reach*(1+(action.SizeMultiplier??0))*hittableScale;
  }
  return true;
 }
 if(kind!=='role'&&kind!=='cwp')return true;
 if(key==='idolcaptain'||key==='villainredhood')return gap<=action.Range;
 if(key==='succubusnoble'&&kind==='cwp'){
  const facing=distance(u.position,target.position)>1e-5?resolveFacing('auto',target.position,u.position):u.facing;
  return biancaWeaponIntersects(u,target,action,facing);
 }
 let range=Infinity;
 if(key==='summerandroid')range=(kind==='role'?projectileRange(projectiles[action.ProjectileInfo[0].Name]):action.AttackRange)*hittableScale;
 if(key==='forestelf')range=projectileRange(projectiles[action.ProjectileInfo[0].Name])*hittableScale;
 if(key==='invaderknight'&&kind==='cwp')return gapXZ<=
  dashReach(Math.min(action.DashDuration,action.HitTiming[0]-action.DashTiming),action.DashSpeed)+action.Offset+action.Length*.4;
 if(key==='invaderknight')return gapXZ<=5*hittableScale;
 if(key==='dokkaebi')range=projectileRange(projectiles[action.ProjectileInfo[0].Name])*hittableScale;
 if(key==='fallenqueen')range=kind==='role'?action.SearchRange*hittableScale:
  action.ShootOffset+projectileRange(projectiles[action.MythProjectileInfo[0].Name])*hittableScale;
 if(key==='legendaryhero')return gapXZ<=(kind==='role'?action.Length:action.AttackRange)*hittableScale;
 if(key==='fireharpy'&&kind==='cwp')return gapXZ<=action.Length*hittableScale;
 if(key==='sunyeo'&&kind==='cwp')range=action.SearchRange*hittableScale;
 return gapXZ<=range;
}

export function chargeActionRange(game,u){
 const projectile=game.option(u,'cwp').ProjectileInfo?.[0];
 return projectile?projectileRange(u.resource.native.projectiles[projectile.Name]):undefined;
}

// Swept hit tests use the same body and wall geometry as graph projectiles.
function launch(game,u,spec,start,direction,onHit,onEnd,settings={}){
 const began=game.time,accel=spec.Accel??0,angularSpeed=spec.HomingAngularSpeed??0;
 const life=settings.overrideLifetime??Math.min(spec.Lifetime,settings.flightTime??Infinity);
 const hits=new Set(settings.ignores??(settings.ignore==null?[]:[settings.ignore]));
 const targets=game.units.filter(target=>target.team!==u.team);
 let state={position:start,direction,speed:settings.speed??spec.Speed??0};
 const collide=(from,to,heading)=>{
  // Projectile.HitInfo.position is measured at the leading edge of the swept projectile.
  const front=settings.impactAtFront&& (spec.HitBoxWidth??0)*(spec.P2w??1)/2;
  const stepDirection=front?normalize(add(to,from,-1)):null;
  const impactPoint=point=>front?add(point,stepDirection,front):point;
  const hit=sweepProjectile(from,to,targets,game.bounds.walls,spec,heading,hits,
   (enemy,point)=>enemy?(onHit?.(enemy,impactPoint(point))??true):!!settings.stopAtWall);
  if(hit?.target&&front)hit.point=impactPoint(hit.point);
  return hit;
 };
 const end=(hit,atLaunch=false)=>onEnd?.(hit.point,hit.target?'target':'wall',atLaunch);
 if(settings.calculateInner){
  const hit=collide(center(u.position),start,direction);
  if(hit){end(hit,true);return;}
 }
 let elapsed=0;
 game.projectiles.add({bornAt:began,update(dt){
  if(u.hp<=0)return true;
  const previous=elapsed;
  elapsed=Math.min(Math.fround(life),Math.fround(elapsed+Math.fround(dt)));
  const destination=typeof settings.destination==='function'?settings.destination():settings.destination;
  const nextState=stepHomingProjectile(state,Math.fround(elapsed-previous),{accel,angularSpeed,target:destination});
  const hit=collide(state.position,nextState.position,nextState.direction);
  if(hit){end(hit);return true;}
  state=nextState;
  if(elapsed<Math.fround(life))return false;
  onEnd?.(state.position,'expired');
  return true;
 }});
}

export function applyRosterBattleStart(game,u){
 if(u.hero.key==='bridge_driver'){
  const role=game.roleAction(u);
  const weapon=u.resource.native.weapons[u.hero.profile.weaponByAppearance[u.hero.spec.Name]];
  u.roleCharge=weapon.optionIds.includes(310698)?role.UseCount:0;
  u.roleHitCount=0;
  u.roleHitWindowEnd=game.time+role.LimitCoolTime;
 }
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

export function addBridgeDriverRoleCharge(game,u,added){
 const role=game.roleAction(u);
 const {LimitCount:windowLimit=role.LimitCount,LimitCoolTime:windowTime=role.LimitCoolTime}=game.option(u,'cwp');
 if(game.time+1e-9>=u.roleHitWindowEnd){
  u.roleHitWindowEnd=game.time+windowTime;
  u.roleHitCount=0;
 }
 if(u.roleHitCount>=windowLimit)return;
 u.roleHitCount++;
 u.roleCharge=Math.min(role.UseCount,u.roleCharge+added);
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
  const enemies=game.enemies(u).filter(enemy=>shape.type?
   overlapsGraphArea(enemy.position,center,shape,shape.direction,shape.size):overlapsArea(enemy.position,center,shape));
  if(shape.fieldOrder==='cylinder')sortCylinderHits(enemies,center);
  else if(shape.fieldOrder)game.sortFieldSphereHits(enemies,center,shape.Radius);
  for(const enemy of enemies)callback(enemy);
  return enemies.length;
 };
 const shot=(name,start,direction,hit,end,settings={})=>{
  const spec=projectiles[name];
  if(!spec)throw Error('缺少原生投射物 '+name);
  launch(game,u,spec,start,direction,hit,end,settings);
 };
 const dash=(direction=forward,targetBound=false)=>{
  if(!(a.DashDuration>0))return;
  const speed=a.DashSpeed*(1+(a.DashMultiplier??0));
  const targetPosition=targetBound&&target.hp>0?target.position:null;
  const path=shortDashPath(u.position,targetPosition,direction,speed,a.DashDuration,0,options.manualControl?speed:speed*.6);
  module.dash={delay:a.DashTiming??a.ShootTiming,duration:a.DashDuration,...path,slide:false};
  // The preview bakes character displacement into its animation path.
  // Colosseum sweeps the dash through live collisions instead.
  module.actor.graphPath=[{time:0,position:[0,0,0]}];
 };
 const connect=(enemy,last)=>last&&enemy===target?{ailment:{kind:a.Connect.toLowerCase(),gauge:100},forceAilment:true}:{};
 const skill=a.OverrideModifierBase??a.ModifierBase+(a.ModifierAdd??0)*(options.skillLevel-1);
 const ailment=a.Ailment?{kind:a.Ailment,gauge:a.AilmentGauge+(a.AilmentGaugeAdd??0)*(options.skillLevel-1)}:null;
 const delayedArea=(time,run)=>game.schedule(game.time+time,()=>{if(game.state==='running')run();});
 simulate({game,u,kind,a,target,module,forward,origin,seed:options.seed,options,liveAim,special,weapon,at,dmg,area,shot,dash,connect,skill,ailment,delayedArea});
 if(Number.isFinite(module.aimUntil))module.sampleAim??=liveAim;
 const cost=module.staminaCost??a.StaminaPerAction??0;
 module.graphTrace={events,stamina:{before:u.stamina,after:u.stamina-cost>1e-6?u.stamina-cost:0}};
 return true;
}

function dokkaebi({game,u,kind,a,target,module,forward,liveAim,options,special,at,dmg,area,shot,connect,skill,ailment,delayedArea}){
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
  const hit=enemy=>{dmg(enemy,a.ModifierBase*conversion()/2);game.buff(enemy,a.DebuffName,u);return false;};
  at(a.ShootTiming,()=>{
   const direction=liveAim(),start=add(add(u.position,[0,.375,0]),direction,a.ShootOffset);
   shot(outbound,start,direction,hit,(end,reason)=>{
    if(reason!=='expired')return;
    const toward=target.hp>0?aim(end,target.position,direction):direction;
    const side=direction[2]*toward[0]-direction[0]*toward[2]<0?-90:90;
    const tangent=rotate(direction,side);
    shot(inbound,end,tangent,hit,null,{destination:start});
   },{calculateInner:true});
  });
 }else if(kind==='support'){
  const center=target.position.slice();
  at(a.HitTiming,()=>area(center,{radius:a.Radius},enemy=>dmg(enemy,a.TotalDpsMult,connect(enemy,true))));
 }else{
  module.aimUntil=a.ShootTiming;
  module.actor.graphPath=[{time:0,position:[0,0,0]}];
  at(a.DashTiming,()=>{
   const direction=liveAim().map(value=>-value);
   const duration=dashDurationUntilWall(u.position,direction,a.DashSpeed,a.DashDuration,game.bounds.walls);
   const speed=a.DashSpeed*(options.manualControl?1:.6);
   module.dash={delay:a.DashTiming,duration,direction,distance:speed*duration/2,slide:true};
  });
  at(a.ShootTiming,()=>{
   const direction=liveAim(),start=add(add(u.position,[0,.375,0]),direction,a.Offset);
   const name=a.ProjectileInfo[0].Name,spec=u.resource.native.projectiles[name];
   const destination=target.hp>0?target.position:ground(game,add(start,direction,projectileRange(spec)));
   const delta=add(destination,start,-1),length=Math.hypot(...delta);
   const trajectory=length?delta.map(value=>value/length):direction;
   const count=a.HitTiming.length;
   shot(name,start,trajectory,null,(point,reason,atLaunch)=>{
    if(reason==='wall')return;
    // A muzzle hit activates the field before the Lua action advances it in the same frame.
    const fieldPosition=ground(game,point);
    const initialElapsed=atLaunch?game.frameDelta:0;
    a.HitTiming.forEach((time,index)=>delayedArea(Math.max(0,time-initialElapsed),()=>area(fieldPosition,
     {type:'Cylinder',Radius:a.MinRadius+(a.MaxRadius-a.MinRadius)*index/count,Height:characterSize[1],IsCenterToBottom:true,fieldOrder:'cylinder'},
     enemy=>dmg(enemy,skill/count,{ailment,ailmentRatio:1/count,stun:.4,stunFactor:stunFactors.NormalEnhanced,continueAfterDeath:true}))));
   },{flightTime:length/spec.Speed,calculateInner:true,impactAtFront:true});
  });
 }
}

function invaderknight({game,u,kind,a,target,module,forward,liveAim,options,weapon,at,dmg,area,connect,skill,ailment,delayedArea}){
 if(kind==='basic'){
  const wave=a.AttackType==='wave',stomp=a.AttackType==='stomp';
  module.actor.graphPath=[{time:0,position:[0,0,0]}];
  const path=shortDashPath(u.position,target.hp>0?target.position:null,forward,a.DashSpeed,a.DashDuration,
   0,options.manualControl?a.DashSpeed:a.DashSpeed*.6);
  module.dash={delay:wave?.1:stomp?0:a.HitTiming,duration:a.DashDuration,...path,slide:true};
  module.passCharacterCollision=wave;
  const hitTargets=new Map(),interval=.1;
  const shape={direction:forward,radius:a.Radius,angle:a.Angle,length:a.Length,width:a.Width,fromCenter:wave};
  const hit=()=>area(add(u.position,forward,a.Offset??0),shape,enemy=>{
   const prior=hitTargets.get(enemy.id);
   if(prior&&(!wave||prior.count===3||game.time+1e-8<prior.next))return;
   const amount=dmg(enemy,a.ModifierBase/(wave?3:1),{stun:.4,stunFactor:stunFactors.Normal});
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
   const targetPosition=target.hp>0?target.position:null;
   const speed=targetPosition&&duration>0?Math.min(a.DashSpeed,2*boundsDistanceXZ(u.position,targetPosition)/duration):a.DashSpeed;
   const path=shortDashPath(u.position,targetPosition,direction,speed,duration);
   module.dash={delay:a.DashTiming,duration,...path,slide:false};
  });
  at(a.HitTiming[0],()=>{
   center=add(u.position,direction,a.Offset);
   const box={type:'RotatableCube',direction,size:[a.Length,characterSize[1],a.Length]};
   for(const time of a.HitTiming)delayedArea(time-a.HitTiming[0],()=>area(center,box,enemy=>{
    const scale=hits.has(enemy.id)?a.SubDamageScale:a.MainDamageScale;
    hits.add(enemy.id);
    dmg(enemy,skill*scale,{ailment,ailmentRatio:scale,stun:.4,stunFactor:stunFactors.NormalEnhanced,continueAfterDeath:true});
   }));
  });
 }
}

function idolcaptain({game,u,kind,a,target,module,seed,forward,liveAim,special,weapon,at,dmg,area,shot,connect,skill,ailment,delayedArea}){
 if(kind==='basic'){
  // ManualSoundWave releases AI movement and supplies a decaying speed
  // multiplier within the native 30 Hz DashFrame window.
  module.movementRelease=true;
  const [dashStart,dashEnd]=a.DashFrame.map(frame=>frame/30);
  module.movementScale=elapsed=>elapsed>=dashStart&&elapsed<dashEnd?
   2.2*(dashEnd-elapsed)/(dashEnd-dashStart):0;
  at(0,()=>{
   const allies=game.team(u);
   const enhanced=a.Name===game.optionById(u,320315).EnhanceActionName;
   const patient=allies.reduce((lowest,ally)=>ally.hp/ally.maxHp<lowest.hp/lowest.maxHp?ally:lowest,u);
   for(const ally of enhanced?allies:[patient]){
    // IdolCaptainSpecialOption reads FieldObjectStatsBehaviour.MaxHpWoMod.
    game.heal(u,ally,Math.floor(game.maxHpWithoutModifier(ally)*(enhanced?special.LastHealRatio:special.HealRatio)));
    if(enhanced)game.buff(ally,special.BuffName,u);
   }
   if(game.time-u.passiveTime<weapon.CoolTime)return;
   u.passiveTime=game.time;
   for(const ally of allies)game.buff(ally,ally.leader?weapon.LeaderBuffName:weapon.BuffName,u);
  });
  const hit=new Set();
  const forwardSpread=u.evaForwardSpread??false;
  // ManualSoundWave uses its synchronized flag to alternate the sweep on exit.
  if(a.Angle.length>1)module.onExit=()=>{u.evaForwardSpread=!forwardSpread;};
  const rng=new UnityRand(seed),available=a.MythProjName.slice(),fps=u.resource.native.frameRate??30;
  let castAim=forward;
  module.aimUntil=a.ShootFrame[0]/fps;
  for(const [index,frame] of a.ShootFrame.entries()){
   const pick=rng.nextUint()%available.length,projectile=available.splice(pick,1)[0];
   const angle=a.Angle.at(forwardSpread?index:-1-index)??0;
   at(frame/fps,()=>{
    // OnStateUpdate clears the tracked target when the first projectile has fired.
    if(index===0)castAim=liveAim();
    const direction=rotate(castAim,angle),start=add(center(u.position),direction,.5);
    const spec=u.resource.native.projectiles[projectile];
    shot(projectile,start,direction,enemy=>{
     const primary=a.MainDamageScale??1;
     const scale=hit.has(enemy.id)?(1-primary)/(a.ShootFrame.length-1):primary;
     hit.add(enemy.id);
     // ManualSoundWave uses ProjectileSpec.AttackModifier with CalculateAttackModifier.
     dmg(enemy,spec.AtkModifier*scale,{useRawAttack:true,stun:.4,stunFactor:spec.StunFactor??0});
    },null,{calculateInner:true});
   });
  }
 }else if(kind==='support'){
  const center=target.position.slice();
  // BasicSupportBattleAction resolves area damage before timed party buffs.
  at(a.CalcStartTiming,()=>area(center,{radius:a.DamageRadius},enemy=>
   dmg(enemy,a.TotalDpsMult??a.DpsMultiplier,connect(enemy,true))));
  at(a.BuffTiming,()=>{
   for(const ally of game.team(u))game.buff(ally,a.TotalDpsMult?a.MythBuffName:a.BuffName,u,a.BuffLevel);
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

function fallenqueen({game,u,kind,a,target,module,liveAim,options,weapon,at,dmg,area,shot,connect,skill,ailment,delayedArea}){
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
    dmg(enemy,a.ModifierBase/a.ShootTiming.length,radial?{}:{stun:.4,stunFactor:stunFactors.Normal});
   },null,{calculateInner:true});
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
   const direction=liveAim(),origin=center(u.position);
   const projectileInfo=options.optionIds.includes(a.MythOptionId)?a.MythProjectileInfo:a.ProjectileInfo;
   shot(projectileInfo[0].Name,add(origin,direction,a.ShootOffset),direction,enemy=>{
    dmg(enemy,skill*a.MainDamageScale,{ailment,ailmentRatio:a.MainDamageScale,stun:.4,stunFactor:stunFactors.Normal});
   },null,{calculateInner:true});
   const contacts=new Map(),seconds=a.ReduceTiming+a.ReduceDuration;
   const scale=(1-a.MainDamageScale)/a.MaxHit;
   for(let i=1;i<=Math.ceil(seconds/frame);i++)delayedArea(a.HitDelay+i*frame,()=>{
    const time=i*frame,expand=a.BaseLength+(a.MaxLength-a.BaseLength)*clamp(time/a.ExpandDuration);
    const retract=a.MaxLength*clamp((time-a.ReduceTiming)/a.ReduceDuration);
    if(expand<=retract)return;
    const box={type:'RotatableCube',direction,size:[expand-retract,characterSize[1],a.Width],IsCenterToSide:true};
    area(add(origin,direction,retract),box,enemy=>{
     const contact=contacts.get(enemy.id)??{count:0,next:0};
     if(contact.count>=a.MaxHit||contact.next>time+1e-8)return;
     contacts.set(enemy.id,{count:contact.count+1,next:time+a.DamageTerm});
     dmg(enemy,skill*scale,{ailment,ailmentRatio:scale,stun:.4,stunFactor:stunFactors.Normal,continueAfterDeath:true});
    });
   });
  });
 }
}

function legendaryhero({game,u,kind,a,target,module,forward,liveAim,special,weapon,at,dmg,area,shot,dash,connect,skill,ailment}){
 if(kind==='basic'){
  const modifier=a.ModifierBase*(1+weapon.ManualDpsMultiplier);
  if(a.AttackType==='throw'){
   module.movementRelease=true;
   at(a.CanMoveTiming,()=>{if(u.action?.source===a)u.action.controlsMovement=false;});
   at(a.ShootTiming,()=>{
    if(u.action?.source===a)u.action.controlsMovement=true;
    const direction=liveAim(),name=a.ThrowProjectileInfo[0].Name;
    const spec=u.resource.native.projectiles[name];
    const range=projectileRange(spec),maxHits=weapon.ShieldHitCount??3;
    function throwShield(start,direction,remaining,previous){
     shot(name,start,direction,(enemy,point)=>{
      if(enemy.id===previous)return false;
      dmg(enemy,modifier,{stun:.4,stunFactor:stunFactors.Normal});
      if(weapon.ManualDamageModifier)dmg(enemy,weapon.ManualDamageModifier,{damageType:'Melee, Passive',
       damageSourceType:'CwpOption',skipActionScale:true});
      if(remaining===maxHits&&special.ThrowDefenceBuffName){
       for(const ally of game.team(u))game.buff(ally,special.ThrowDefenceBuffName,u);
      }
      const dps=game.aggroDps(u);
      game.addAggro(u,enemy,dps===0?1:dps*(a.AggroMultiplier-a.ModifierBase),true);
      if(remaining<=1)return true;
      const rebound=special.ThrowDefenceBuffName?point:[enemy.position[0],point[1],enemy.position[2]];
      let next;
      // The Lua repeat/break leaves the outer traversal running through the ordered cylinder hits.
      area(rebound,{type:'Cylinder',Radius:range,Height:1,fieldOrder:'cylinder'},other=>{
       if(other!==enemy)next=other;
      });
      if(next)throwShield(rebound,aim(rebound,next.position,direction),remaining-1,enemy.id);
      return true;
     },null,{calculateInner:previous==null,impactAtFront:true});
    }
    const offset=u.team===0?.5:1;
    throwShield(add(add(u.position,[0,.375,0]),direction,offset),direction,maxHits);
   });
  }else if(a.AttackType==='slash'){
   module.movementRelease=true;
   at(a.ShootTiming,()=>{
    const direction=liveAim(),offset=u.team===0?.5:1;
    shot(a.SlashProjectileInfo[0].Name,add(center(u.position),direction,offset),direction,
     enemy=>{dmg(enemy,modifier,{stun:.4,stunFactor:stunFactors.Normal});},null,{calculateInner:true});
   });
  }else{
   module.aimUntil=a.DashTiming;
   module.actor.graphPath=[{time:0,position:[0,0,0]}];
   const contacts=new Map(),scale=1+(a.SizeMultiplier??0),height=characterSize[1];
   const shape=a.AttackType==='thrust'
    ?{type:'RotatableCube',size:[a.Length*scale,height,a.Width*scale],direction:forward,IsCenterToSide:true}
    :{type:'Cylinder',Radius:a.Radius*scale,Height:height,fieldOrder:'cylinder'};
   let elapsed;
   at(a.DashTiming,()=>{shape.direction=liveAim();dash(shape.direction,true);elapsed=0;});
   module.updateFrame=dt=>{
    if(elapsed==null)return;
    elapsed=Math.fround(elapsed+Math.fround(dt));
    area(center(u.position),shape,enemy=>{
     const contact=contacts.get(enemy.id);
     if(contact&&(contact.count>=2||Math.fround(elapsed-contact.at)<Math.fround(.12)))return;
     contacts.set(enemy.id,{count:(contact?.count??0)+1,at:elapsed});
     dmg(enemy,modifier/2,{stun:.4,stunFactor:stunFactors.Normal});
    });
   };
  }
 }else if(kind==='role'){
  let direction=forward;
  module.aimUntil=a.DashTiming;
  module.actor.graphPath=[{time:0,position:[0,0,0]}];
  at(0,()=>game.buff(u,a.BuffName,u));
  at(a.DashTiming,()=>{direction=liveAim();dash(direction,true);});
  at(a.HitTiming,()=>area(center(u.position),{type:'RotatableCube',direction,
   size:[a.Length,characterSize[1],a.Width],IsCenterToSide:true},enemy=>{
   const amount=dmg(enemy,a.ModifierBase*(1+a.RoleDpsMultiplier),{stun:.4,stunFactor:stunFactors.Normal});
   if(amount)game.drainShield(u,amount,a.ShieldMultiplier);
  }));
 }else if(kind==='support'){
  const count=a.HitTiming.length;
  a.HitTiming.forEach((time,index)=>at(time,()=>{
   const direction=liveAim();
   shot(a.ProjectileInfo[0].Name,add(add(u.position,[0,.375,0]),direction,.5),direction,enemy=>{
    dmg(enemy,a.TotalDpsMult/count,connect(enemy,index===count-1));
   },null,{calculateInner:true});
  }));
 }else{
  module.aimUntil=a.ActionDuration;
  at(a.ActionDuration,()=>{
   const landing=target.hp>0&&distance(u.position,target.position)<=a.AttackRange?target.position:add(u.position,liveAim(),a.AttackRange);
   const groundPoint=ground(game,landing),cylinder={type:'Cylinder',Radius:a.Radius,Height:characterSize[1],fieldOrder:'cylinder'};
   const changed=new Set(),rest=(1-a.MainDamageScale)/(a.HitTiming.length-1);
   for(const time of a.HitTiming)game.schedule(game.time+time,()=>{
    if(game.state!=='running')return;
    area(center(groundPoint),cylinder,enemy=>{
     const scale=changed.has(enemy.id)?rest:a.MainDamageScale;
     changed.add(enemy.id);
     dmg(enemy,skill*scale,{ailment,ailmentRatio:scale,stun:.4,stunFactor:stunFactors.NormalEnhanced,continueAfterDeath:true});
    });
   });
  });
 }
}

function fireharpy({game,u,kind,a,target,module,forward,liveAim,options,special,weapon,at,dmg,area,connect,skill,ailment,delayedArea}){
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
  const duration=a.DashDuration/rate,speed=a.DashSpeed*(a.DashMultiplier??1)*rate,delay=a.DashTiming/rate;
  module.actor.graphPath=[{time:0,position:[0,0,0]}];
  at(delay,()=>{
   const path=shortDashPath(u.position,target.id===null?null:target.position,forward,speed,duration,0,options.manualControl?speed:speed*.6);
   module.dash={delay,duration,...path,slide:false};
  });
  const hitShape={type:'Cylinder',Radius:a.Radius*(a.RadiusMultiplier??1),Height:characterSize[1],fieldOrder:'cylinder'};
  for(const time of a.HitTiming)at(time/rate,()=>{
   const hitCenter=add(center(u.position),forward,a.Offset);
   let modifier=a.ModifierBase/a.HitTiming.length;
   area(hitCenter,hitShape,enemy=>{
    // ManualFireHarpy keeps the modified value while iterating the field hits.
    modifier*=1+weapon.ManualDamageMultiplier+(enemy.hero.spec.ElementalType==='Fire'?0:weapon.ElementalMultiplier);
    hit(enemy,modifier,{stun:.4,stunFactor:stunFactors.Normal});
    game.buff(u,special.ManualBuffName,u);
   });
  });
 }else if(kind==='role'){
  const movement=game.optionById(u,310419);
  const direction=facingVectors[options.direction];
  const speed=movement.DashSpeed*(options.manualControl?1:.6);
  module.actor.graphPath=[{time:0,position:[0,0,0]}];
  module.dash={direction,delay:movement.DashTiming,duration:movement.DashDuration,distance:speed*movement.DashDuration/2,slide:false};
  at(0,()=>{game.buff(u,a.BuffName,u);game.buff(u,special.RoleBuffName,u);});
 }else if(kind==='support'){
  at(a.HitTiming,()=>{hit(target,a.TotalDpsMult,connect(target,true));for(const member of game.team(u))game.buff(member,a.BuffName,u);});
 }else{
  module.aimUntil=a.ActionDuration;
  at(a.ActionDuration,()=>{
   const center=add(u.position,[0,1,0]),direction=liveAim(),contacts=new Map();
   const secondary=(1-a.MainDamageScale)/Math.floor(a.HitDuration/a.DamageTerm);
   for(let i=1;i*frame<=a.HitDuration+1e-8;i++)delayedArea(i*frame,()=>{
    const length=a.Length*Math.min(1,i*frame/a.ExpandDuration);
    const box={type:'RotatableCube',direction,size:[length,2,a.Width],IsCenterToSide:true};
    area(center,box,enemy=>{
     const ready=contacts.get(enemy.id);
     if(ready>game.time+1e-8)return;
     const scale=ready==null?a.MainDamageScale:secondary;
     contacts.set(enemy.id,game.time+a.DamageTerm);
     hit(enemy,skill*scale,{ailment,ailmentRatio:scale,stun:.4,stunFactor:stunFactors.NormalEnhanced,continueAfterDeath:true});
    });
   });
  });
 }
}

function sunyeo({game,u,kind,a,target,module,forward,origin,liveAim,weapon,at,dmg,area,shot,connect,skill,ailment,delayedArea}){
 const baseSpecial=game.optionById(u,320596);
 if(kind==='basic'){
  module.aimUntil=a.ShootTiming;
  module.actor.graphPath=[{time:0,position:[0,0,0]}];
  const bonus=a.StaminaPerAction===0;
  const name=bonus?a.ProjectileInfo[0].Name:(a.MythProjectileInfo??a.ProjectileInfo)[0].Name;
  const projectile=u.resource.native.projectiles[name];
  const explosion={type:'Sphere',Radius:projectile.ExplosionRadius};
  at(a.ShootTiming,()=>{
   const direction=liveAim();
   if(bonus){
    for(const [key,buff] of u.buffs)if(buff.name===baseSpecial.RoleBuffName)u.buffs.delete(key);
   }
   const launchFacing=Math.abs(direction[0])>=Math.abs(direction[2])?(direction[0]<0?'left':'right'):(direction[2]<0?'down':'up');
   const side=launchFacing==='left'||launchFacing==='right';
   const offset=bonus?(side?0:-.4):dabinAimOffsets[launchFacing].shoot[2];
   const muzzle=aim([0,0,0],add(direction,[-direction[2],0,direction[0]],offset),direction);
   const launch=add(add(u.position,[0,.375,0]),muzzle,bonus ? .9 : a.ShootOffset);
   const modifier=Math.max(a.ActionDuration,game.roster.battleConstants.staminaBreakTime)+u.staminaMax/game.roster.battleConstants.staminaRefillPerSecond;
   shot(name,launch,direction,(primary,contact)=>{
    if(bonus)area(contact,explosion,enemy=>
     dmg(enemy,enemy===primary?a.ModifierBase:a.ExplosionModifier,{stun:.4,stunFactor:stunFactors.Normal,damageSourceType:'Manual, CwpOption'}));
    else{
     const impact=modifier*(game.hasBuff(u,weapon.RoleHitBuffName)?1+weapon.DamageModifier:1);
     area(contact,explosion,enemy=>{
      dmg(enemy,impact,{stun:.4,stunFactor:stunFactors.Normal});
      game.buff(enemy,weapon.DebuffName,u);
     });
    }
    return !bonus;
   },null,{calculateInner:true});
   if(bonus){
    game.buff(u,weapon.RoleHitBuffName,u);
    module.dash={delay:a.ShootTiming,duration:a.DashDuration,direction:direction.map(value=>-value),
     distance:a.DashSpeed*a.DashDuration/2,slide:false};
   }
  });
 }else if(kind==='role'){
  at(a.ActionDuration,()=>game.buff(u,baseSpecial.RoleBuffName,u));
 }else if(kind==='support'){
  const hit=new Set();
  const beam={type:'RotatableCube',size:[a.Length,a.Height,a.Width],IsCenterToSide:true,direction:forward};
  module.actor.graphPath=[{time:0,position:[0,0,0]}];
  module.aimUntil=a.ShootTiming;
  at(a.ShootTiming,()=>{
   beam.direction=liveAim();
   module.dash={delay:a.ShootTiming,duration:a.DashDuration,direction:beam.direction.map(value=>-value),
    distance:a.DashSpeed*a.DashDuration/2,slide:false};
  });
  for(let i=0;i*frame<=a.AttackDuration+1e-8;i++)at(a.ShootTiming+i*frame,()=>{
   area(origin,beam,enemy=>{
    if(hit.has(enemy.id))return;
    hit.add(enemy.id);dmg(enemy,a.TotalDpsMult,connect(enemy,true));
   });
  });
  at(a.BuffTiming,()=>{for(const member of game.team(u))game.buff(member,a.BuffName,u);});
 }else{
  module.aimUntil=a.ShootTiming;
  let direction=forward,fieldTarget;
  at(a.ShootTiming,()=>{direction=liveAim();fieldTarget=target.hp>0?target:null;});
  at(a.FieldTiming,()=>{
   const targetPosition=fieldTarget&&distance(u.position,fieldTarget.position)<=a.SearchRange?fieldTarget.position:add(u.position,direction,a.SearchRange);
   const fieldPosition=ground(game,targetPosition);
   const rest=(1-a.MainScale)/(a.HitTiming.length-1);
   a.HitTiming.forEach((time,index)=>delayedArea(time,()=>{
    const scale=index===0?a.MainScale:rest;
    area(fieldPosition,{type:'Cylinder',Radius:a.Radius,Height:a.Height,IsCenterToBottom:true},
     enemy=>dmg(enemy,skill*scale,{ailment,ailmentRatio:scale,stun:.4,stunFactor:stunFactors.NormalEnhanced,continueAfterDeath:true}));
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
  const rounds=equipment.magazineSize,last=u.stamina<=arabelleStaminaCost;
  const enhanced=!last&&game.time>=(u.launcherEnhancedAt??0);
  const coefficient=((rounds-1)*.25+Math.max(.25,game.roster.battleConstants.staminaBreakTime)+
   u.staminaMax/game.roster.battleConstants.staminaRefillPerSecond)/(rounds-1+native.projectiles[source.SuperProjectileName].AtkModifier);
  module.actor.end=.25;module.staminaCost=arabelleStaminaCost;module.movementRelease=true;
  const shoot=(name,modifier,direction)=>{
   const spec=native.projectiles[name];
   shot(name,muzzle(direction),direction,null,point=>area(point,{type:'Sphere',Radius:spec.ExplosionRadius},enemy=>
    dmg(enemy,modifier,{damageType:'Projectile'})),{stopAtWall:true,calculateInner:true});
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
  const p=native.projectiles[a.ProjectileInfo[0].Name],position=center(target.position);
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
   delayedArea(elapsed+frame,()=>area(position,{type:'Sphere',Radius:p.ExplosionRadius},enemy=>
    dmg(enemy,a.TotalDpsMult,connect(enemy,true))));
  });
 }else if(kind==='cwp'){
  const p=native.projectiles[a.ProjectileName],mainTargets=new Set(),damaged=new Set();
  const explosion={type:'Sphere',Radius:p.ExplosionRadius};
  const redirectArea={type:'Cylinder',Radius:a.RefreshDistance,Height:3};
  at(a.PrepareDuration,()=>{
   const direction=liveAim();
   const grenade=(start,heading,remaining,planned,previous)=>{
    let direct;
    shot(a.ProjectileName,start,heading,body=>{direct=body;return true;},point=>{
     const near=game.enemies(u).filter(body=>overlapsGraphArea(body.position,point,explosion));
     const primary=direct??(near.includes(planned)?planned:null);
     if(primary)mainTargets.add(primary.id);
     for(const body of near){
      const scale=damaged.has(body.id)?a.SubDamageScale:a.MainDamageScale;
      damaged.add(body.id);
      dmg(body,skill*scale,{damageType:'Projectile',ailment,ailmentRatio:scale});
     }
     if(!remaining)return;
     delayedArea(a.RefreshDuration,()=>{
      const last=primary??previous;
      const candidates=game.enemies(u).filter(body=>body!==last);
      const distance3d=body=>Math.hypot(...add(center(body.position),point,-1));
      const fresh=candidates.filter(body=>!mainTargets.has(body.id)&&overlapsGraphArea(body.position,point,redirectArea))
       .sort((left,right)=>distance3d(left)-distance3d(right))[0];
      const lateralDistanceSquared=body=>(body.position[0]-point[0])**2+(body.position[2]-point[2])**2;
      // ShootRoutine compares the squared XZ distance directly with RefreshDistance on fallback.
      const repeat=fresh?null:candidates.filter(body=>mainTargets.has(body.id)&&lateralDistanceSquared(body)<=a.RefreshDistance)
       .sort((left,right)=>lateralDistanceSquared(left)-lateralDistanceSquared(right))[0];
      const next=fresh??repeat;
      if(next)grenade(point,aim(point,next.position,heading),remaining-1,next,last);
     });
    },{ignore:previous?.id,stopAtWall:true,calculateInner:remaining===a.LimitGuide,
     ...(remaining<a.LimitGuide?{speed:a.RefreshSpeed,overrideLifetime:a.RefreshDistance/a.RefreshSpeed}:{})});
   };
   grenade(muzzle(direction),direction,a.LimitGuide,target);
  });
 }
}

function forestelf({game,u,kind,a,target,module,forward,liveAim,weapon,at,dmg,area,shot,connect,skill,ailment,delayedArea}){
 const backward=forward.map(value=>-value);
 const {projectiles}=u.resource.native;
 const aimArrow=(start,destination)=>{
  const delta=add(destination,start,-1),length=Math.hypot(...delta);
  return {direction:length>1e-5?delta.map(value=>value/length):forward,length};
 };
 const targetPoint=(start,spec)=>target.hp>0?center(target.position):add(start,liveAim(),projectileRange(spec));
 if(kind==='basic'){
  const first=a.AttackType==='tumbling';
  module.movementRelease=!first;
  if(first){
   const reach=Math.min(a.DashSpeed*a.DashDuration/2,Math.max(a.DashPivotDist-distance(u.position,target.position),0))*.6;
   module.dash={delay:a.DashTiming,duration:a.DashDuration,direction:backward,distance:reach,slide:false};
   module.actor.graphPath=[{time:0,position:[0,0,0]}];
  }
  const base=projectiles[a.ProjectileInfo[0].Name],firstArrow=first?weapon.ProjectileInfo[0].Name:base.Name;
  const explosion={type:'Sphere',Radius:base.ExplosionRadius};
  const reflectArea={type:'Cylinder',Radius:weapon.ReflectRange,Height:1};
  function ricochet(point,previous,remaining){
   if(remaining<=0||u.hp<=0)return;
   // The Lua break ends its repeat block, so each eligible object overwrites the direction.
   const next=game.enemies(u).filter(enemy=>enemy!==previous&&overlapsGraphArea(enemy.position,point,reflectArea))
    .sort((left,right)=>pointToCharacterXZ(point,left.position)-pointToCharacterXZ(point,right.position)).at(-1);
   if(!next)return;
   const spec=projectiles[weapon.ProjectileInfo[1].Name],{direction}=aimArrow(point,center(next.position));
   const targetPosition=add([0,0,0],direction,projectileRange(spec));
   const flightTime=Math.hypot(...add(targetPosition,point,-1))/spec.Speed;
   shot(spec.Name,point,direction,(enemy,contact)=>{
    dmg(enemy,a.ModifierBase);
    ricochet(contact,enemy,remaining-1);
    return true;
   },null,{ignore:previous.id,flightTime});
  }
  at(a.ShootTiming,()=>{
   const start=center(u.position),spec=projectiles[firstArrow];
   const {direction,length}=first?aimArrow(start,targetPoint(start,spec)):{direction:forward,length:Infinity};
   shot(firstArrow,start,direction,(enemy,point)=>{
    area(point,explosion,other=>dmg(other,a.ModifierBase));
    if(first){
     game.buff(u,weapon.BuffName,u);
     ricochet(point,enemy,weapon.MaxReflectCount);
    }
    return true;
   },(point,why)=>{if(why!=='target')area(point,explosion,enemy=>dmg(enemy,a.ModifierBase));},
   {flightTime:length/spec.Speed,stopAtWall:!first,calculateInner:true});
  });
 }else if(kind==='support'){
  at(a.ShootTiming,()=>shot(a.ProjectileInfo[0].Name,center(u.position),liveAim(),
   enemy=>{dmg(enemy,a.TotalDpsMult,connect(enemy,true));return false;},null,{calculateInner:true}));
 }else if(kind==='cwp'){
  module.dash={delay:a.DashTiming,duration:a.DashDuration,direction:backward,distance:a.DashSpeed*.6*a.DashDuration/2,slide:false};
  module.actor.graphPath=[{time:0,position:[0,0,0]}];
  const count=a.HitTiming.length,spec=projectiles[a.ProjectileInfo[0].Name];
  at(a.ShootTiming,()=>{
   const start=center(u.position),{direction,length}=aimArrow(start,targetPoint(start,spec));
   shot(spec.Name,start,direction,null,point=>{
    const fieldPosition=ground(game,point);
    for(const timing of a.HitTiming)delayedArea(timing,()=>area(fieldPosition,
     {type:'Cylinder',Radius:a.Radius,Height:characterSize[1],IsCenterToBottom:true},
     enemy=>dmg(enemy,skill/count,{ailment,ailmentRatio:1/count,stun:.4,stunFactor:stunFactors.NormalEnhanced,continueAfterDeath:true})));
   },{flightTime:length/spec.Speed,stopAtWall:true,calculateInner:true});
  });
 }
}

function summerandroid({game,u,kind,a,target,module,forward,liveAim,special,weapon,at,dmg,area,shot,connect,skill,ailment,delayedArea}){
 const {native}=u.resource;
 if(kind==='basic'||kind==='role'){
  const role=kind==='role',name=a.ProjectileInfo[0].Name;
  const mark=game.buffSpec(u,weapon.LastTargetBuffName);
  const marked=enemy=>game.hasBuff(enemy,mark.Name);
  const removeOwnMark=enemy=>{
   if(enemy?.buffs.get(mark.BuffGroup)?.senderId===u.id)enemy.buffs.delete(mark.BuffGroup);
  };
  const homing=role&&target.id!=null&&marked(target);
  module.actor.end=a.ActionDuration;module.movementRelease=true;
  if(module.tracks&&kind==='basic')module.tracks=module.tracks.filter(track=>(track.link?.delay??0)<a.ActionDuration-1e-8);
  at(a.ShootTiming,()=>{
   const direction=liveAim(),offset=native.weapons[u.hero.profile.weaponByAppearance[u.hero.spec.Name]].shootOffset;
   shot(name,add(center(u.position),direction,offset),direction,null,point=>{
    let first=true;
    area(point,{type:'Sphere',Radius:native.projectiles[name].ExplosionRadius,fieldOrder:true},enemy=>{
     const bonus=role&&marked(enemy);
     if(!role&&first){
      const previous=game.get(u.summerAndroidMarked);
      if(previous!==enemy||!marked(enemy)){
       removeOwnMark(previous);
       if(game.buff(enemy,mark.Name,u))u.summerAndroidMarked=enemy.id;
      }
      first=false;
     }
     dmg(enemy,a.ModifierBase+(bonus?weapon.RoleAdditionalModifier:0),{stun:.4,stunFactor:stunFactors.Normal});
     game.buff(u,role?special.RoleBuffName:special.ManualBuffName,u);
     if(bonus)removeOwnMark(enemy);
     if(!role)game.buff(u,weapon.BuffName,u);
    });
   },{calculateInner:true,destination:homing?()=>target.hp>0?center(target.position):null:null});
  });
 }else if(kind==='support'){
  const name=a.ProjectileInfo[0].Name,projectile=native.projectiles[name];
  const offset=native.weapons[u.hero.profile.weaponByAppearance[u.hero.spec.Name]].shootOffset??.5;
  const direction=normalize(add(target.position,u.position,-1));
  at(a.ShootTiming,()=>shot(name,add(center(u.position),direction,offset),direction,enemy=>enemy===target,point=>{
   area(point,{type:'Sphere',Radius:projectile.ExplosionRadius,fieldOrder:true},enemy=>dmg(enemy,a.TotalDpsMult,connect(enemy,true)));
   for(const ally of game.team(u))game.buff(ally,a.BuffName,u);
  },{calculateInner:true}));
 }else if(kind==='cwp'){
  module.actor.end=a.ActionDuration;
  const count=a.ShootTiming.length;
  const searchArea={type:'Cylinder',Radius:a.AttackRange,Height:3};
  at(a.DeployTiming,()=>{
   const base=u.position.slice();
   // The Lua action replaces its one field state when a new battery deploys.
   u.summerAndroidBattery=base;
   let last;
   for(const [index,timing] of a.ShootTiming.entries()){
    let point;
    delayedArea(timing+a.HitDelay-.2,()=>{
     if(u.summerAndroidBattery!==base)return;
     const next=game.enemies(u).filter(enemy=>overlapsGraphArea(enemy.position,base,searchArea))
      .sort((left,right)=>pointToCharacterXZ(base,left.position)-pointToCharacterXZ(base,right.position)||
       Math.hypot(...add(left.position,base,-1))-Math.hypot(...add(right.position,base,-1)))[0];
     if(next)point=ground(game,next.position);
     else{
      const previous=last?add(last,base,-1):rotate([1,0,0],game.rng.nextFloat()*360);
      const [x,,z]=rotate(previous,90+game.rng.nextFloat()*180);
      const direction=normalize([x,previous[1],z]);
      point=ground(game,add(base,direction,1.5+game.rng.nextFloat()*(a.AttackRange-1.5)));
     }
     last=point;
    });
    delayedArea(timing+a.HitDelay,()=>{
     if(u.summerAndroidBattery!==base)return;
     area(point,{type:'Sphere',Radius:a.Radius,fieldOrder:true},enemy=>
      dmg(enemy,skill/count,{ailment,ailmentRatio:1/count,stun:.4,stunFactor:stunFactors.NormalEnhanced,continueAfterDeath:true}));
     if(index===count-1)u.summerAndroidBattery=null;
    });
   }
  });
 }
}

function succubusnoble({game,u,kind,a,target,module,options,weapon,origin,forward,at,dmg,area,shot,connect,skill,ailment,delayedArea}){
 if(kind==='basic'){
  const manual=game.optionById(u,20350350);
  const rule=u.resource.native.plans.find(plan=>plan.action===a.Name).nativeCharge;
  module.actor.end=a.MaxChargeDuration+a.AttackDuration;module.movementRelease=true;
  module.actor.graphPath=[{time:0,position:[0,0,0]}];
  let chargeTarget=target.id==null?null:target,direction=forward;
  module.updateChargeAim=()=>{
   if(chargeTarget?.hp<=0){
    const locked=game.get(u.targetId);
    chargeTarget=locked?.hp>0?locked:null;
   }
   if(chargeTarget)direction=aim(u.position,chargeTarget.position,direction);
   else direction=facingVectors[u.facing];
  };
  module.releaseCharge=(charge,level)=>{
   const targetPosition=chargeTarget?.hp>0?chargeTarget.position:null;
   const speed=rule.dashSpeedPerLevel*level;
   const path=shortDashPath(u.position,targetPosition,direction,speed,rule.dashDuration,rule.stopOffset,options.manualControl?speed:speed*.6);
   const enhanced=game.hasBuff(u,manual.RoleBuffName);
   const row=(enhanced?manual.CwpProjectileInfo:weapon.ProjectileInfo)[level-1];
   const start=add(center(u.position),direction,rule.projectileOriginOffset+(row.Offset??0));
   const modifier=(Math.min(charge,a.MaxChargeDuration)+a.AttackDuration)*(enhanced?1+manual.ManualDamageModifier:1);
   for(const [key,buff] of u.buffs)if([manual.RoleBuffName,weapon.BuffName].includes(buff.name))u.buffs.delete(key);
   shot(row.Name,start,direction,enemy=>{
    const amount=dmg(enemy,modifier,{stun:.4,stunFactor:stunFactors.Normal});
    if(amount)game.heal(u,u,amount*weapon.HealModifier);
   },null,{calculateInner:true});
   return {target:chargeTarget,direction,enhanced,dash:{delay:0,duration:rule.dashDuration,...path,slide:false}};
  };
 }else if(kind==='support'){
  at(a.CalcStartTiming,()=>{
   if(a.BuffTarget==='Self')game.buff(u,a.BuffName,u);
   area(target.position,{radius:a.DamageRadius},enemy=>dmg(enemy,a.TotalDpsMult,connect(enemy,true)));
  });
 }else if(kind==='cwp'){
  const castHits=new Set(),explosionHits=new Map(),sub=(1-a.MainDamageScale)/(a.MaxHits-1);
  const impact=(enemy,scale)=>dmg(enemy,skill*scale,{ailment,ailmentRatio:scale,stun:.4,stunFactor:stunFactors.NormalEnhanced,continueAfterDeath:true});
  const direction=facingVectors[options.direction];
  const cylinder=radius=>({type:'Cylinder',Radius:radius,Height:characterSize[1]});
  at(0,()=>{
   area(origin,cylinder(a.CastRadius),enemy=>{castHits.add(enemy.id);impact(enemy,sub);});
   for(let index=0;index<a.Limit;index++){
    const point=ground(game,add(origin,direction,a.Offset+index*a.Distance)),begin=a.AttackTiming+index*a.DelayTerm;
    const shape=cylinder(a.Radius);
    const perSpike=new Map();
    for(let step=0;step*frame<=a.ExplosionDuration;step++){
     const time=begin+step*frame;
     delayedArea(time,()=>area(point,shape,enemy=>{
      const count=explosionHits.get(enemy.id)??0;
      if(count+(castHits.has(enemy.id)?1:0)>=a.MaxHits||time+1e-8<(perSpike.get(enemy.id)??-Infinity))return;
      perSpike.set(enemy.id,time+a.DamageTerm);explosionHits.set(enemy.id,count+1);
      impact(enemy,count===0?a.MainDamageScale:sub);
     }));
    }
   }
  });
 }
}

const actions={invaderknight,dokkaebi,idolcaptain,fallenqueen,legendaryhero,fireharpy,sunyeo,villainredhood,succubusnoble,forestelf,summerandroid};
