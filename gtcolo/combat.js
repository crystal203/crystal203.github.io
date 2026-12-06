import {graphActionBoundsRange,graphActionHittable,interpretActionGraph,runActionGraph,sampleGraphPath} from './graph-combat.js';
import {UnityRand} from '/gtlibrary/gtfx/native-random.js';
import {resolveFacing} from '/gtlibrary/gtfx/targeting.js';
import {maxStats} from './stats.js';
import {addEquipmentShield,battleStyleFor,consumeEquipmentShield,equipmentDamage,equipmentDebuffResistance,magnitude,onEquipmentDamage,pruneEquipmentShield,supportsShield,teamRelicOptions} from './equipment.js';
import {applyPoisonAilment,applyPoisonBuff,clearPoisonAilment,tickPoisonAilment} from './ailment-poison.js';
import {advanceShortDash,boundsDistance,characterSize,findApproachPath,hasClearMeleeLane,hasClearMovement,hasClearProjectileLane,moveCharacter,moveFollowingCharacter,overlapsGraphArea,positionAwayFromBlocker,selectFleeDirection,steerAroundContact} from './movement.js';
import {BattleRiskMap,gridCoordinate,riskPerAttack} from './risk-map.js';
import {addBridgeDriverRoleCharge,applyRosterBattleLeave,applyRosterBattleStart,arabelleStaminaCost,biancaWeaponFacing,canUseRosterAction,chargeActionRange,rosterAction,selectRosterActionTarget,tickForestElfOption} from './roster-actions.js';
import {bethDarkBallOptionId} from './formation.js';
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[2]-b[2]);
const normalize=v=>{const l=Math.hypot(v[0],v[2]);return l?[v[0]/l,0,v[2]/l]:[1,0,0];};
const relative=(p,o)=>[p[0]-o[0],p[1]-o[1],p[2]-o[2]];
const lower=s=>String(s||'').toLowerCase();
const ailmentNames={down:'击倒',poison:'重伤',aerial:'击飞'};
const ailmentResistanceFields={down:'DownResistance',poison:'PoisonResistance',aerial:'AerialResistance'};
const noelHoldout='buff_gnome_doctor_role_0';
const aggroFields={melee:'Melee',tanker:'Tanker',projectile:'Projectile',supporter:'Supporter'};
const preference=(observer,target)=>observer.hero.spec[aggroFields[target.hero.spec.CoopClass]+'AggroModifier']??1;
const buffClasses={SymbolAttackScale:'TotalAttackScale',SymbolDefenseScale:'DefenseScale'};
const timedStackClasses=new Set(['StackableTotalAttackScale','StackableDefenseScale','StackableNormalSkillScale',
 'StackableSuperSkillScale','StackableCritical','StackableCriticalMultiplierScale','StackableDefenseDamageScale']);
const damageResistanceClasses=new Set(['DamageResistance','StackableDamageResistance']);
const damageElementAliases={Basic:'None',Water:'Ice'};
const actionDamageSources={basic:'Manual',role:'Role',cwp:'Super',support:'Support',myth:'Myth',equipment:'Option'};
const defaultBattleSeed=20261130;
// Stage.SetMaximumDeltaTimeByMode applies ConstantsData.ColosseumStage after timeScale.
const colosseumMaxFrameDelta=.035;
const followingReplanInterval=Math.fround(.1);
export function colosseumFrameDelta(wallSeconds,speed=1){
 return Math.fround(Math.min(wallSeconds*speed,colosseumMaxFrameDelta));
}
const facingDirection={left:[-1,0,0],right:[1,0,0],front:[0,0,-1],back:[0,0,1]};
const supportSearchArea={type:'Cylinder',Radius:7,Height:10};
export function mixBattleSeed(value){
 value=Math.imul(value^(value>>>16),0x7feb352d);
 value=Math.imul(value^(value>>>15),0x846ca68b);
 return (value^(value>>>16))>>>0;
}
const nativeOptionIndexes=new WeakMap();
const optionFragments={special:'special_option',cwp:'cwp_option',manual:'manual_option',support:'support_option'};
const indexFirst=(rows,key)=>{
 const index=new Map();
 for(const row of rows)if(!index.has(row[key]))index.set(row[key],row);
 return index;
};
function optionIndex(native){
 let index=nativeOptionIndexes.get(native);
 if(!index){
  const rows=Object.values(native.options);
  const named=Object.fromEntries(Object.entries(optionFragments).map(([kind,fragment])=>
   [kind,rows.find(o=>o.Name.includes('_myth_'+fragment))??rows.find(o=>o.Name.endsWith('_'+fragment))??{}]));
  index={named,byId:indexFirst(rows,'Id')};nativeOptionIndexes.set(native,index);
 }
 return index;
}
const supportCanInterrupt=new Set(['basic','role','cwp']);
const usesChargeState=u=>u.hero.ai?.Name?.startsWith('PartyMemberCharge:');
const usesPersistentAttackState=u=>u.hero.ai?.Name?.startsWith('PartyMemberPersisten:');
const usesStaminaAttackState=u=>u.hero.ai?.Name?.startsWith('PartyMemberProjectilePersistenV2:');
const usesContinuousAttackState=u=>usesPersistentAttackState(u)||u.hero.ai?.Name?.startsWith('PartyMemberProjectilePersisten');
const usesProjectileState=u=>usesPersistentAttackState(u)||usesChargeState(u)||u.hero.ai?.Name?.startsWith('PartyMemberProjectile');
const usesSupportTriggerState=u=>u.hero.ai?.Name?.startsWith('PartyMemberSupportTrigger:');
const usesMeleeComboState=u=>u.hero.ai?.Name?.startsWith('PartyMemberMeleeTrigger:');
const usesMeleeTriggerState=u=>usesSupportTriggerState(u)||usesMeleeComboState(u);
const usesMeleePreparation=u=>usesMeleeTriggerState(u)||u.hero.ai?.Name?.startsWith('PartyMemberInvaderKnight:');
const canAct=(u,time)=>u.hp>0&&u.stunUntil<=time&&!(u.ailment?.until>time);
const hasAttackStamina=u=>u.stamina>0&&u.staminaBreakElapsed==null;
const isDebuff=(spec,level)=>spec.ClassName==='SilenceWeaponSkill'||Object.keys(spec).some(key=>
 !key.startsWith('Duration')&&/(Base|Add)$/.test(key)&&magnitude(spec,key.replace(/(Base|Add)$/,''),level)<0);

export class Colosseum {
 constructor(roster,resources,options,{onEvent,onAction,projectileEffects,onMovementBlocked,equipmentCatalog,accountBonuses=[{},{}],headless=false}={}){
  Object.assign(this,{roster,resources,options,onEvent,onAction,projectileEffects,onMovementBlocked,equipmentCatalog,accountBonuses,headless});this.rng=new UnityRand(defaultBattleSeed);this.state='formation';this.time=0;this.timerElapsed=0;this.units=[];this.pending=[];this.sequence=0;this.duration=120;this.manual=false;this.bounds={minX:-8,maxX:8,minZ:-4,maxZ:4};this.buffIndexes=new WeakMap();
 }
 prepareFormation(placements){
  const relicSets=teamRelicOptions(placements,this.equipmentCatalog);
  return placements.map((p,i)=>{
   const hero=this.roster.heroes.find(h=>h.key===p.key),resource=this.resources.get(p.key);
   const stats=maxStats(hero,this.roster,this.options,p.equipment,this.equipmentCatalog,relicSets[i],this.accountBonuses[p.team]);
   return {hero,resource,stats};
  });
 }
 setSeed(seed){
  this.seed=seed===undefined?defaultBattleSeed:seed>>>0;this.seedActions=seed!==undefined;
  this.rng=new UnityRand(this.seed);
 }
 reset(placements,seed,prepared){
  this.setSeed(seed);
  this.time=0;this.frameDelta=0;this.timerElapsed=0;this.pending=[];this.sequence=0;this.state='formation';this.winner=null;this.winnerHpRatio=null;this.supportReadyAt=[.5,.5];this.activeGraphs=new Set();this.projectiles=new Set();this.riskMap=new BattleRiskMap();
  this.fleePool=[];
  this.pendingAIMoves=[];
  const formation=prepared??this.prepareFormation(placements);
  this.units=placements.map((p,i)=>{
   const {hero,resource,stats}=formation[i];
   const maxHp=this.roomHp(stats,p.leader);
   const stamina=hero.spec.Stamina;
   return {id:i+1,...p,hero,resource,stats,maxHp,hp:maxHp,shield:0,position:p.position.slice(),origin:p.position.slice(),facing:p.facing??(p.team===0?'right':'left'),buffs:new Map(),gauges:{down:0,poison:0,aerial:0},ailment:null,combo:0,stamina,staminaMax:stamina,stunUntil:0,readyAt:0,action:null,cooldowns:{role:0,support:0},weaponMana:0,holdoutHits:0,aggro:new Map(),targetId:null,metrics:{damage:0,shield:0},lastSpecial:-Infinity,passiveTime:-Infinity,usedThreshold:false};
  });
  this.fieldRegistrationOrder=0;
  for(const unit of this.units)unit.fieldRegistrationOrder=++this.fieldRegistrationOrder;
  for(const team of new Set(this.units.map(u=>u.team))){
   const members=this.units.filter(u=>u.team===team),auras=new Map();
   for(const source of members)for(const [id,level]of Object.entries(source.stats.options)){
    const o=this.options[id];if(!o?.IsPartyBuff||!o.BuffId)continue;
    const aura=auras.get(o.BuffId);
    if(aura)aura.level+=level;
    else auras.set(o.BuffId,{source,level});
   }
   for(const [id,{source,level}] of auras){
    const spec=this.buffSpec(source,id);
    if(spec)for(const u of members)this.buff(u,spec.Name,source,level,Infinity,true);
   }
   for(const u of members){
    u.maxHp=u.hp=this.roomHp(u.stats,u.leader,this.buffValue(u,'HpScale','HpScale'));
    const skill=u.hero.weapon.skill,action=this.actionBy(u,'cwp');
    // The native display shows the unmodified cost divided by the base refill rate.
    u.weaponManaCost=Math.fround(Number.isFinite(action?.ManaCostBase)?
     action.ManaCostBase-(action.ManaCostAdd??0)*(skill.levels.at(-1)-1):skill.cooldown.at(-1)*this.baseManaRefill());
    u.weaponManaRate=this.manaRefill(u);
   }
  }
  this.emit('reset');
 }
 start(seed){
  if(this.state!=='formation')return;
  if(seed!==undefined)this.setSeed(seed);
  // The asynchronous stage sends StageControlStart before BattleStart.
  for(const member of this.units.filter(u=>u.hp>0)){
   const activation=this.leaderOpeningBuff(member);
   if(activation)this.buff(member,activation.spec.Name,activation.leader,activation.level,undefined,true);
  }
  this.state='running';this.emit('start');
  for(const u of this.units){
   const role=this.roleAction(u);
   if(role?.Role==='Charge'){
    u.roleUses=role.UseCount;
    u.roleRechargeAt=this.time+this.roleCooldown(u,role);
   }
   for(const rate of u.stats.battleStartShieldRates)this.shield(u,u,Math.fround(u.maxHp*Math.fround(rate)));
   applyRosterBattleStart(this,u);
  }
  // PvPControlStart follows both parties entering the battle.
  for(const seira of this.units.filter(u=>u.hp>0&&u.hero.key==='bridge_messenger')){
   const native=seira.resource.native,ids=native.heroOptionIds[seira.hero.spec.Name];
   const special=this.optionById(seira,320695),mythId=special.MythOptionId;
   const delay=ids?.includes(mythId)?this.optionById(seira,mythId).CoolTime:0;
   const fxInfo=native.graphs[special.GraphName].variables.find(variable=>variable.name==='fx_debuff').value;
   const preset=fxInfo.OptionalName.find(row=>ids?.includes(row.Key))?.Value??fxInfo.PresetName;
   for(const enemy of this.enemies(seira)){
    this.emit('stage-effect',{unit:enemy.id,source:seira.id,preset});
    const role=this.roleAction(enemy);
    if(!role)continue;
    const cooldown=this.roleCooldown(enemy,role,true);
    if(cooldown<=0)continue;
    // The option graph resets the clock before adding the evolved bonus.
    const readyAt=this.time+cooldown+delay;
    if(role.Role==='Charge')enemy.roleRechargeAt=readyAt;
    else enemy.cooldowns.role=readyAt;
   }
  }
 }
 applyBattleTolerances({allyTaunt=1,taunt=1,training=1,performance=1}){
  if(this.state!=='formation')throw Error('战斗公差须在开局前应用');
  const offense=training*performance,durability=training/performance;
  for(const u of this.units){
   if(u.hero.spec.CoopClass==='tanker')u.tauntScale=u.team===0?allyTaunt:taunt;
   if(u.team!==1||(offense===1&&durability===1))continue;
   const {stats}=u;
   u.stats={...stats,attack:stats.attack*offense,dps:stats.dps*offense,rawAttack:stats.rawAttack*offense,
    defense:stats.defense*durability,rawHp:stats.rawHp*durability,hp:Math.max(1,Math.trunc(stats.hp*durability))};
   u.hp=u.maxHp=Math.max(1,Math.trunc(u.maxHp*durability));
  }
 }
 leaderOpeningBuff(member){
  const leader=this.team(member).find(u=>u.leader);
  if(!leader)return null;
  const bonus=this.actionBy(leader,'myth')?.BuffInfo?.find(row=>row.Content==='Default');
  const spec=bonus&&this.buffSpec(leader,bonus.BuffName);
  return spec?{spec,level:bonus.Level,leader}:null;
 }
 team(u){return this.units.filter(v=>v.team===u.team&&v.hp>0);}
 enemies(u){return this.units.filter(v=>v.team!==u.team&&v.hp>0);}
 setUnitPosition(unit,position){
  const previous=unit.position;
  // Field movement stores the position in a Unity Vector3 before the next query.
  const x=Math.fround(position[0]),y=Math.fround(position[1]),z=Math.fround(position[2]);
  if(previous[0]!==x||previous[1]!==y||previous[2]!==z){
   // MoveInPartition re-adds the moving body, including within a partition.
   unit.fieldRegistrationOrder=++this.fieldRegistrationOrder;
   unit.position=[x,y,z];
  }
 }
 sortFieldSphereHits(hits,center,radius){
  if(hits.length<2)return;
  const scale=Math.fround(1/(this.bounds.partitionSize??10));
  const partition=(coordinate,offset)=>Math.floor(Math.fround(Math.fround(Math.fround(coordinate)+Math.fround(offset))*scale));
  const startX=partition(center[0],-radius),startZ=partition(center[2],-radius);
  const firstX=unit=>Math.max(startX,partition(unit.position[0],-characterSize[0]/2));
  const firstZ=unit=>Math.max(startZ,partition(unit.position[2],-characterSize[2]/2));
  // GetFieldObjectsInRadius scans X then Z and keeps the first encounter of each body.
  hits.sort((a,b)=>firstX(a)-firstX(b)||firstZ(a)-firstZ(b)||a.fieldRegistrationOrder-b.fieldRegistrationOrder);
 }
 get(id){return Number.isInteger(id)?this.units[id-1]:undefined;}
 arenaHeightAt(x,z){return this.bounds.floorHeights?.get(`${gridCoordinate(x)},${gridCoordinate(z)}`)??this.bounds.floorHeight??0;}
 get remainingTime(){return Math.max(0,Math.fround(Math.fround(this.duration)-this.timerElapsed));}
 openingTargets(){
  // Use a separate set of locks so formation previews never prime the battle.
  const preview=Object.assign(Object.create(Colosseum.prototype),{time:0,
   units:this.units.map(u=>({...u,targetId:null,aggro:new Map(),action:null,followPath:null}))});
  return preview.units.map(u=>[u.id,preview.target(u)?.id]);
 }
 buffIndex(u){
  const native=u.resource.native;
  let index=this.buffIndexes.get(native);
  if(!index){
   const rows=[...Object.values(native.buffs),...Object.values(this.equipmentCatalog?.buffSpecs??{})];
   index={rows,byName:indexFirst(rows,'Name'),byId:indexFirst(rows,'Id')};this.buffIndexes.set(native,index);
  }
  return index;
 }
 buffSpecs(u){return this.buffIndex(u).rows;}
 buffSpec(u,key){const index=this.buffIndex(u);return (typeof key==='number'?index.byId:index.byName).get(key);}
 option(u,kind){return optionIndex(u.resource.native).named[kind]??{};}
 optionById(u,id){return optionIndex(u.resource.native).byId.get(id);}
 battleStyle(u){return battleStyleFor(u);}
 actionBy(u,type){const n=u.resource.native,style=this.battleStyle(u),weapon=n.weapons[u.hero.profile.weaponByAppearance[u.hero.spec.Name]||u.hero.profile.weapon];
  if(type==='cwp')return n.actions[weapon.action];
  if(type==='basic'){const names=style.ClassBattleActions||style.ManualBattleActions;return n.actions[names[u.combo%names.length]];}
  if(type==='role'){
   if(u.hero.key==='invaderknight'&&(u.bethDarkBall===false||!n.heroOptionIds[u.hero.spec.Name]?.includes(bethDarkBallOptionId)))return;
   const names=supportsShield(u.hero)?style.BattleActions:Object.keys(n.actions);
   return names.map(name=>n.actions[name]).find(a=>a&&/^(GraphRole:|Role)/.test(a.Name));
  }
  if(type==='support'){
   const support=Object.values(n.options).find(o=>o.Class==='BattleAction'&&/^(GraphSupport:|BasicSupport:)/.test(o.BattleActionName));
   if(support&&n.actions[support.BattleActionName])return n.actions[support.BattleActionName];
  }
  return Object.values(n.actions).find(a=>type==='myth'?/^(GraphMyth:|Myth)/.test(a.Name):/^(GraphSupport:|BasicSupport:)/.test(a.Name));
 }
 roleAction(u){return this.actionBy(u,'role');}
 roleCooldown(u,role,opening=false){
  // Noel changes her role parameters in the holdout buff's add/expire handlers.
  if(u.hero.key==='gnomedoctor'&&!opening)return role.CoolTime;
  const graph=u.resource.native.graphs[role.GraphName];
  const setup=graph?.nodes.find(node=>node.$type==='CharacterTool.SetupRoleParameter');
  if(!setup)return role.CoolTime??0;
  const input=graph.connections.find(edge=>edge.destinationUnit.$ref===setup.$id&&edge.destinationKey==='CoolTime');
  const key=input&&graph.nodes.find(node=>node.$id===input.sourceUnit.$ref)?.defaultValues?.Key?.$content;
  const staticCooldown=key?(role[key]??graph.variables.find(variable=>variable.name===key)?.value?.StaticData):undefined;
  return staticCooldown??setup.defaultValues?.CoolTime?.$content??0;
 }
 canChain(u,target){
  const trigger=lower(this.actionBy(u,'support')?.Trigger),ailment=target?.ailment;
  return u.hp>0&&target?.hp>0&&u.cooldowns.support<=this.time&&ailment?.until>this.time&&(trigger==='all'||trigger===ailment.kind);
 }
 partyChainActive(party){
  return party.some(unit=>unit.action?.kind==='support'&&unit.action.end>this.time+1e-9);
 }
 chainHudTarget(leader){
  if(!leader||leader.hp<=0)return null;
  const party=this.team(leader),[facingX,,facingZ]=facingDirection[leader.facing];
  const [x,y,z]=leader.position,center=[x,y+characterSize[1]/2,z];
  let target=null,nearest=Infinity,frontSelected=false;
  for(const enemy of this.enemies(leader)){
   if(!overlapsGraphArea(enemy.position,center,supportSearchArea)||!party.some(u=>this.canChain(u,enemy)))continue;
   const dx=enemy.position[0]-x,dz=enemy.position[2]-z,distance=Math.hypot(dx,dz);
   const inFront=dx*facingX+dz*facingZ>=distance*Math.SQRT1_2;
   if(frontSelected&&!inFront)continue;
   const preferFront=!frontSelected&&inFront&&distance<=supportSearchArea.Radius;
   if(!preferFront&&distance>=nearest)continue;
   target=enemy;
   nearest=distance;
   frontSelected||=preferFront;
  }
  return target;
 }
 chainCaster(leader,target){
  const party=this.team(leader);
  if(this.partyChainActive(party))return null;
  // The late-update callbacks run in character registration order, which follows the preset slots.
  return party.find(member=>(!member.action||supportCanInterrupt.has(member.action.kind))&&canAct(member,this.time)&&this.canChain(member,target))??null;
 }
 trySupportActions(){
  for(const leader of this.units.filter(u=>u.leader&&u.hp>0)){
   if(this.time+1e-9<this.supportReadyAt[leader.team]||this.manual&&leader.team===0)continue;
   const target=this.chainHudTarget(leader);
   if(!target)continue;
   const member=this.chainCaster(leader,target);
   if(member)this.perform(member,'support',false,target);
  }
 }
 addAggro(source,observer,amount,taunt=false,duration=0){
  if(source.team===observer.team||source.hp<=0||observer.hp<=0||amount<=0)return;
  const scale=Math.fround((1+this.buffValue(source,'AggroGrantScale','Scale'))*preference(observer,source));
  const added=Math.fround(Math.fround(amount*(taunt?(source.tauntScale??1):1))*scale);
  if(added<=0)return;
  let entry=observer.aggro.get(source.id);
  if(!entry)observer.aggro.set(source.id,entry={value:0,at:this.time});
  if(duration>0){
   (entry.temporary??=[]).push({value:added,expires:this.time+duration});
   entry.temporaryValue=Math.fround((entry.temporaryValue??0)+added);
  }else entry.value=Math.fround(entry.value+added);
  entry.at=this.time;
 }
 aggroValue(observer,sourceId){
  const entry=observer.aggro.get(sourceId);
  if(!entry||!(this.get(sourceId)?.hp>0))return 0;
  return Math.fround(entry.value+(entry.temporaryValue??0));
 }
 expireAggro(observer){
  for(const [id,entry] of observer.aggro){
   const source=this.get(id);
   if(!source||source.hp<=0){observer.aggro.delete(id);continue;}
   const grants=entry.temporary;
   for(let i=(grants?.length??0)-1;i>=0;i--){
    const grant=grants[i];
    if(grant.expires>this.time)continue;
    entry.temporaryValue=Math.fround(entry.temporaryValue-grant.value);
    grants.splice(i,1);
   }
   if(entry.value>0&&this.time-entry.at>5&&boundsDistance(observer.position,source.position)>8){
    observer.aggro.delete(id);
    continue;
   }
   if(!entry.value&&!entry.temporary?.length)observer.aggro.delete(id);
  }
 }
 aggroDps(unit){
  // StatCalculator.GetDps builds the critical/weapon factor before multiplying by attack.
  const f=Math.fround,critical=f(Math.max(0,Math.min(1,unit.stats.critical)));
  const factor=f(f(1+critical)*f(unit.hero.attackToDps));
  return f(f(unit.stats.rawAttack)*factor);
 }
 target(u){
  const candidates=this.enemies(u),current=candidates.find(v=>v.id===u.targetId);
  const distance=v=>dist(u.position,v.position);
  const threat=v=>this.aggroValue(u,v?.id);
  const projectile=usesProjectileState(u)&&u.hero.ai.IsBlockedByWall!==false;
  const closest=valid=>valid.reduce((nearest,enemy)=>!nearest||distance(enemy)<distance(nearest)?enemy:nearest,
   valid.includes(current)?current:null);
  if(projectile){
   // A follow or persistent attack has its own target. Ordinary damage does not select a new one.
   if(current&&!u.refreshTarget)return current;
   u.refreshTarget=false;
   return this.selectTarget(u,closest(candidates),current?'nearest':'search');
  }
  // Ordinary aggro is read by OnTarget. Keep the current lock during follow
  // and until the timed idle substate entered after an action has finished.
  if(current&&(u.action||u.followPath||this.time<(u.targetSearchAt??0)))return current;
  const select=(enemy,reason)=>{
   if(usesSupportTriggerState(u)&&enemy){
    const maxDistance=u.hero.ai.MaxTargetDistance??Infinity;
    // CheckMaxTargetDistance measures the gap between the combat bounds.
    const inRange=target=>boundsDistance(u.position,target.position)<=maxDistance;
    if(maxDistance>.2&&!inRange(enemy)){
     const distanceXZ=target=>Math.hypot(u.position[0]-target.position[0],u.position[2]-target.position[2]);
     const nearer=candidates.reduce((nearest,target)=>!nearest||distanceXZ(target)<distanceXZ(nearest)?target:nearest,null);
     if(nearer&&inRange(nearer))return this.selectTarget(u,nearer,'nearestInRange');
    }
   }
   return this.selectTarget(u,enemy,reason);
  };
  let strongest=current;
  for(const candidate of candidates)if(threat(candidate)>threat(strongest))strongest=candidate;
  if(threat(strongest)>0){
   const gap=Math.fround(boundsDistance(u.position,strongest.position));
   const multiplier=Math.fround(gap<=5?1.1:1.3);
   const threshold=Math.fround(Math.fround(threat(current))*multiplier);
   const selected=current&&Math.fround(threat(strongest))<=threshold?current:strongest;
   return select(selected,'aggro');
  }
  // SearchTargetWithCharacter keeps a valid existing target before its allocation fallback.
  if(current)return select(current,'held');
  const locks=v=>this.units.filter(other=>other!==u&&other.hp>0&&other.targetId===v.id).length;
  let selected=current;
  for(const candidate of candidates){
   if(!selected||preference(u,candidate)>preference(u,selected)||
    (preference(u,candidate)===preference(u,selected)&&
     (locks(candidate)<locks(selected)||(locks(candidate)===locks(selected)&&distance(candidate)<distance(selected)))))selected=candidate;
  }
  return select(selected,'search');
 }
 selectTarget(u,selected,reason){
  const target=selected?.id??null,previous=u.targetId;
  if(previous!==target){
   u.targetId=target;
   u.followPath=null;
   u.refreshTarget=false;
   this.emit('target',{unit:u.id,previous,target,reason});
  }
  return selected??null;
 }
 enterTargetIdle(u){
  if(!usesMeleePreparation(u))return;
  if(!(this.manual&&u.team===0))u.combo=0;
  this.stopFleeing(u);
  u.followPath=null;
  u.targetSearchAt=this.time+(u.hero.ai.IdleTime??0);
 }
 cancelAction(u,reason){
  const action=u.action;
  if(!action)return;
  u.action=null;
  action.module.onExit?.();
  if(action.kind==='role'&&u.hero.key==='bridge_driver')u.roleHitWindowEnd=this.time;
  if(u.hp>0)this.enterTargetIdle(u);
  action.cancelled=true;
  for(const {sender,id} of this.riskMap.ranges.values())if(sender===u)this.riskMap.remove(u,id);
  this.emit('action-cancel',{unit:u.id,kind:action.kind,token:action.token,reason});
 }
 buff(u,name,sender=u,level=0,duration,preBattle=false){
  const spec=this.buffSpec(sender,name);if(!spec)return;
  if(spec.ClassName==='MultipleGroup'){for(let i=0;i<spec.BuffId.length;i++){const b=this.buffSpec(sender,spec.BuffId[i]);if(b)this.buff(u,b.Name,sender,spec.Level[i],duration,preBattle);}return;}
  if(spec.ClassName==='DebuffCure'){this.cure(u);return;}
  if(spec.ClassName==='Shield'){
   const amount=Math.trunc(Math.fround((spec.ShieldBase??0)+(spec.ShieldAdd??0)*level));
   const lifetime=duration??spec.Duration;
   this.shield(sender,u,amount,lifetime>=0?lifetime:undefined);
   return;
  }
  if(spec.ClassName==='Poison')return applyPoisonBuff(this,u,sender,spec,level);
  const nativeDuration=(spec.Duration??spec.DurationBase??0)+(spec.DurationAdd||0)*level;
  const lifetime=duration??nativeDuration;
  if(isDebuff(spec,level)&&lifetime>=0){
   // DamageResistanceBuff and DefenseScaleBuff share the negative-defense category.
   const type=damageResistanceClasses.has(spec.ClassName)||magnitude(spec,'DefenseScale',level)<0?'Defense':magnitude(spec,'AttackScale',level)<0?'Attack':null;
   if(this.resistsDebuff(u,type))return;
  }
  const key=spec.BuffGroup||name,previous=u.buffs.get(key),old=previous?.expires>this.time?previous:null;
  const expires=lifetime<0?Infinity:this.time+lifetime;
  // Same native group uses the strongest magnitude; refresh duration.
  const strength=s=>Math.max(...Object.entries(s).filter(([k,v])=>/(Base|Add)$/.test(k)&&typeof v==='number').map(([,v])=>Math.abs(v)),0);
  const chosen=old&&strength(old.spec)>strength(spec)?old.spec:spec;
  const instance={spec:chosen,name:chosen.Name,stacks:Math.min(chosen.StackCap||1,(old?.stacks||0)+1),level,preBattle,
   senderId:chosen===spec?sender.id:old.senderId,expires};
  if(timedStackClasses.has(chosen.ClassName)){
   // Native TryStack queues each application, including applications above StackCap.
   const sameStack=old?.name===chosen.Name&&old.senderId===instance.senderId;
   const queue=sameStack?old.stackExpirations??[]:[];
   while(queue[0]<this.time)queue.shift();
   queue.push(expires);
   if(sameStack)instance.level=old.level;
   instance.stackExpirations=queue;
   instance.stacks=Math.min(chosen.StackCap||1,queue.length);
  }
  u.buffs.set(key,instance);
  if(name===noelHoldout)u.holdoutHits=0;
  this.emit('buff',{unit:u.id,name});
  return true;
 }
 resistsDebuff(u,type){
  const equipment=type?equipmentDebuffResistance(u,type):0;
  const chance=1-(1-equipment)*(1-this.buffValue(u,'DebuffResistanceScale','Scale'));
  return chance>=1||chance>0&&this.rng.nextFloat()<chance;
 }
 buffValue(u,cls,field,element){
  let value=0;
  for(const b of u.buffs.values())if(b.expires>this.time&&
   (element==null||b.spec.Elemental===element)&&
   (b.spec.ClassName===cls||b.spec.ClassName==='Stackable'+cls||buffClasses[b.spec.ClassName]===cls)){
   value+=magnitude(b.spec,field,b.level)*b.stacks;
  }
  return value;
 }
 cure(u){clearPoisonAilment(u);for(const[k,b]of u.buffs)if(isDebuff(b.spec,b.level))u.buffs.delete(k);}
 roomHp(stats,leader,buff=0){
  const {HpModifier,LeaderHpModifier}=this.roster.colosseum;
  return Math.max(1,Math.trunc(Math.fround(Math.fround(stats.rawHp*(1+buff))*HpModifier*(leader?LeaderHpModifier:1))));
 }
 maxHpWithoutModifier(u){return Math.trunc(Math.fround(u.stats.rawHp*(1+this.buffValue(u,'HpScale','HpScale'))));}
 recovery(u){return u.stats.recovery*(1+this.buffValue(u,'RecoveryScale','RecoveryScale'));}
 baseManaRefill(){return this.equipmentCatalog?.manaPerSecond??10;}
 manaSpeed(u){return Math.fround(Math.fround(1+this.buffValue(u,'ManaRegenScale','Scale'))+Math.fround(u.stats.regen));}
 manaRefill(u){return Math.fround(this.baseManaRefill()*this.manaSpeed(u));}
 cwpCooldown(u){
  const rate=this.manaRefill(u);
  return rate>0?u.weaponManaCost/rate:Infinity;
 }
 recoverWeaponMana(u,amount){
  u.weaponMana=Math.max(0,Math.min(u.weaponManaCost,Math.fround(u.weaponMana+Math.fround(amount))));
 }
 updateWeaponMana(u,dt){
  if(u.weaponMana>=u.weaponManaCost)return;
  const base=this.baseManaRefill(),speed=this.manaSpeed(u);
  u.weaponManaRate=Math.fround(base*speed);
  // CharacterStatsBehaviour.UpdateMana multiplies base refill by frame time before applying the current rate.
  const gain=Math.min(Math.fround(Math.fround(base*Math.fround(dt))*speed),Math.fround(u.weaponManaCost-u.weaponMana));
  if(gain>0)this.recoverWeaponMana(u,gain);
 }
 updateStamina(u,dt){
  const broken=u.staminaBreakElapsed!=null;
  if(!broken&&u.stamina>=u.staminaMax)return;
  const {staminaBreakTime,staminaRefillPerSecond}=this.roster.battleConstants;
  const frame=Math.fround(dt);
  if(broken)u.staminaBreakElapsed=Math.fround(u.staminaBreakElapsed+frame);
  const action=u.action;
  if(!canAct(u,this.time)||broken&&u.staminaBreakElapsed<staminaBreakTime||
     action?.blocksStaminaRecovery&&this.time+1e-9<action.end)return;
  // CharacterStatsBehaviour clears the break on an eligible update that starts at full stamina.
  if(u.stamina>=u.staminaMax){u.staminaBreakElapsed=null;return;}
  const gain=Math.fround(staminaRefillPerSecond*frame);
  u.stamina=Math.min(u.staminaMax,Math.fround(u.stamina+gain));
 }
 attackScale(u){
  const element=this.buffValue(u,'ElementalAttackScale','AttackScale',u.hero.spec.ElementalType);
  // Both buff classes contribute to the per-element attack accumulator.
  return Math.max(0,1+element+this.buffValue(u,'TotalAttackScale','AttackScale'));
 }
 defense(u,channel){
  const f=Math.fround;
  const defenseScale=f(1+f(this.buffValue(u,'DefenseScale','DefenseScale')));
  const channelScale=channel?f(this.buffValue(u,channel+'DefenseScale','DefenseScale')):0;
  return f(f(u.stats.defense)*Math.max(0,f(defenseScale+channelScale)));
 }
 critical(u){
  let value=u.stats.critical+this.buffValue(u,'Critical','Critical')/100;
  for(const buff of u.buffs.values())if(buff.expires>this.time&&buff.spec.ClassName==='CriticalPerMatchElemental'){
   const count=this.units.filter(member=>member.team===u.team&&member.hero.spec.ElementalType===buff.spec.ElementalType).length;
   value+=Math.min(buff.spec.MaxCritical,count*buff.spec.EachCritical)/100;
  }
  return value;
 }
 drainShield(u,damage,ratio){this.shield(u,u,Math.trunc(Math.fround(damage*Math.fround(ratio))));}
 shield(sender,target,amount,duration){
  if(target.hp<=0||amount<=0)return;
  // BuffManager receives a rounded Int32. Native shield callers round ties to even.
  const integer=Math.floor(amount);
  amount=amount-integer===.5&&integer%2===0?integer:Math.round(amount);
  if(!amount)return;
  pruneEquipmentShield(target,this.time);
  const cap=Math.trunc(Math.fround(target.maxHp*this.roster.battleConstants.maxPersistentShieldFactor));
  // ShieldBuff caps its own amount. Timed buffs are distinct from the persistent shield.
  const timedTotal=target.equipmentShields?.reduce((sum,entry)=>sum+entry.amount,0)??0;
  const existing=duration==null?Math.max(0,target.shield-timedTotal):0;
  const granted=Math.min(amount,Math.max(0,cap-existing));
  if(granted){
   target.shield+=granted;
   if(duration!=null)addEquipmentShield(target,granted,this.time+duration);
   sender.metrics.shield+=granted;
   this.emit('shield',{unit:target.id,source:sender.id,amount:granted});
  }
  if(target.hero.key==='gnomedoctor'){
   const special=this.option(target,'special');
   if(this.time-target.lastSpecial>=special.CoolTime){
    target.lastSpecial=this.time;
    for(const ally of this.team(target)){this.buff(ally,special.BuffName,target);this.buff(ally,special.DefenseBuffName,target);}
   }
  }
 }
 heal(sender,target,amount){const value=Math.max(0,Math.min(Math.trunc(amount),target.maxHp-target.hp));target.hp+=value;this.emit('heal',{unit:target.id,amount:value});}
 passiveModifiers(u,t){let attack=1,defense=1;
  if(u.hero.key==='fallenqueen'){const o=this.option(u,'special');attack+=o.DamageModifier;defense-=o.ReductionModifier;}
  if(u.hero.key==='idolcaptain'&&u.action?.kind==='basic')defense-=this.option(u,'cwp').DamageReduceModifier;
  if(u.hero.key==='invaderknight'){
   const o=this.option(u,'special'),area={type:'Sphere',Radius:o.Range};
   // Both options query Field.GetFieldObjectsInRadius against character bounds.
   const count=this.enemies(u).filter(v=>overlapsGraphArea(v.position,u.position,area)).length;
   attack+=Math.min(o.MaxDamageModifier,o.DamageModifier*count);
   defense-=Math.min(o.MaxReductionModifier,o.ReductionModifier*count);
  }
  if(u.hero.key==='firstbishop'){const o=this.option(u,'special'),team=this.team(u).filter(v=>v!==u),fire=team.filter(v=>v.hero.spec.ElementalType==='Fire').length;attack+=o.DamageModifier+Math.min(o.MaxDamageModifier,fire*o.DamageAddModifier);defense-=o.DamageReduceModifier+Math.min(o.MaxDamageReduceModifier,(team.length-fire)*o.DamageAddModifier);}
  if(u.hero.key==='gnomedoctor'){
   if(u.shield>0)defense*=1-this.option(u,'special').DamageReduceModifier;
   if(this.hasBuff(u,noelHoldout))defense*=1-this.option(u,'cwp').DamageReduceModifier;
  }
  if(u.hero.key==='fireharpy')defense*=1-this.option(u,'special').ReductionModifier;
  if(u.hero.key==='summerrie'){
   const special=this.option(u,'special');
   if(u.hp/u.maxHp>=special.HpRatio)defense*=1-special.ReductionModifier;
   else attack*=1+special.DamageModifier;
  }
  if(u.hero.key==='adelanoble'){
   const special=this.option(u,'special'),living=this.team(u).length;
   const dead=this.units.filter(member=>member.team===u.team&&member.hp<=0).length;
   attack+=Math.min((dead+1)*special.DamageModifier,special.MaxDamageModifier)+(living===1?special.DamageModifierLoneSurvive:0);
   defense*=1-Math.min((Math.max(1,living)+1)*special.DefenceModifier,special.MaxDefenceModifier);
  }
  if(u.hero.key==='sunyeo'&&this.hasBuff(u,this.option(u,'cwp').RoleHitBuffName))defense*=1-this.option(u,'cwp').DefenceModifier;
  if(u.hero.key==='bridge_driver'&&u.bridgeDriverSpinning)defense*=1-this.option(u,'special').DamageReduceModifier;
  return {attack,defense};
 }
 superSkillDamageMultiplier(u){
  const f=Math.fround;
  const buffMultiplier=f(1+this.buffValue(u,'SuperSkillScale','AttackScale'));
  return Math.max(0,f(buffMultiplier+f(u.stats.skill)));
 }
 actionDamageScale(u,kind){
  if(kind==='support'){
   const trigger=this.actionBy(u,'support')?.Trigger;
   let bonus=0;
   // SupportActionScaleBuff writes to the modifier slot for its TriggerType.
   for(const {spec,level,stacks,expires} of u.buffs.values()){
    if(expires>this.time&&spec.ClassName==='SupportActionScale'&&spec.TriggerType===trigger){
     bonus=Math.fround(bonus+Math.fround(magnitude(spec,'AttackScale',level)*stacks));
    }
   }
   return Math.max(0,Math.fround(this.superSkillDamageMultiplier(u)+bonus));
  }
  if(kind==='cwp')return this.superSkillDamageMultiplier(u)*(this.roster.colosseum.SuperAttackModifier??1);
  if(kind==='basic'||kind==='role')return Math.max(0,1+this.buffValue(u,'NormalSkillScale','AttackScale'));
  return 1;
 }
 damage(u,t,event,kind){
  const type=event.damageType||'Melee';
  const flags=type.includes(',')?type.split(',').map(flag=>flag.trim()):null;
  const melee=type==='Melee'||flags?.includes('Melee'),projectile=type==='Projectile'||flags?.includes('Projectile');
  const passive=event.passive||flags?.includes('Passive');
  const downfall=type==='Downfall',dot=type==='DotDamage'||downfall;
  const sourceType=event.damageSourceType??actionDamageSources[kind];
  if(!t||t.team===u.team||t.hp<=0||!dot&&!event.continueAfterDeath&&u.hp<=0)return 0;
  const nativeElement=u.hero.spec.ElementalType,nativeOther=t.hero.spec.ElementalType;
  const element=damageElementAliases[nativeElement]??nativeElement,other=damageElementAliases[nativeOther]??nativeOther;
  let ignoreDamage=false,defenseDamageScale=0;
  for(const {spec,level,stacks,expires} of t.buffs.values()){
   if(expires<=this.time)continue;
   if(spec.ClassName==='NoDamage')ignoreDamage=true;
   if(spec.ClassName==='StackableDefenseDamageScale'&&(spec.Elemental==='All'||spec.Elemental===element))
    defenseDamageScale=Math.fround(defenseDamageScale+Math.fround(magnitude(spec,'DefenseScale',level)*stacks));
  }
  pruneEquipmentShield(t,this.time);
  const field=melee?'Melee':projectile?'Projectile':null;
  const gear=equipmentDamage(this,u,t);
  let modifier=event.modifier??1;if(!Number.isFinite(modifier))throw Error('原生伤害系数不是有限数');
  const channelAttack=dot||!field?1:Math.max(0,1+this.buffValue(u,field+'AttackScale','AttackScale'));
  const defense=this.defense(t,dot?null:field);
  const critResistance=gear.criticalResistance+this.buffValue(t,'CriticalResistance','CriticalResistance');
  const supportCritical=sourceType==='Support'?this.buffValue(u,'SupportCritical','Critical')/100:0;
  const crit=Math.min(1,this.critical(u)+supportCritical-critResistance/100),critical=!dot&&(event.forceCritical||this.rng.nextFloat()<crit);
  const criticalScale=gear.criticalScale+this.buffValue(u,'CriticalMultiplierScale','CriticalScale');
  const f=Math.fround;
  const affinity=f((100-(this.roster.elementalResistance[other]?.[element]??0))/100);
  const resistance=this.buffValue(t,'DamageResistance','Resistance',element);
  // GetElementalResistance returns resistance points. GetDamage converts those points to a multiplier.
  const elementalResistance=f(100-f(f(affinity*f(f(100-f(resistance))/100))*100));
  const elemental=f(f(100-elementalResistance)*f(.01));
  const skill=event.skipActionScale?1:this.actionDamageScale(u,kind);
  const hitAilment=t.ailment?.kind,ailmentBonus=hitAilment==='down'&&melee||hitAilment==='aerial'&&projectile?1.5:1;
  const attack=event.useRawAttack?u.stats.attack:u.stats.dps;
  const elementalAttack=f(f(attack)*f(this.attackScale(u)));
  const attackModifier=f(f(modifier)*f(skill));
  const attackOption=f(f(this.passiveModifiers(u,t).attack)*f(gear.attack));
  // CalculateDamageOnly stores the modified elemental attack as an Int32 before GetDamage.
  const baseDamage=Math.trunc(f(f(f(elementalAttack*attackModifier)*attackOption)*f(channelAttack)));
  const protection=f(f(this.passiveModifiers(t,u).defense)*f(gear.defense));
  const reductionScale=this.roster.colosseum.ReductionModifier??1;
  const fixedReduction=reductionScale===0?0:(gear.flat+this.buffValue(t,'DamageReduction','DamageReduction'))*reductionScale;
  const raw=f(f(baseDamage)*f(critical?2+criticalScale:1));
  const defenseFactor=f(100/f(100+f(defense)));
  const damageAfterDefense=f(f(f(raw*defenseFactor)*elemental)*ailmentBonus);
  const afterReduction=f(damageAfterDefense-f(fixedReduction));
  // GetDamage applies the per-element multiplier, then the target's option multiplier.
  const adjusted=downfall?f(f(t.maxHp)*f(modifier)):
   f(f(afterReduction*f(Math.max(0,1-defenseDamageScale)))*protection);
  const amount=ignoreDamage?0:Math.max(0,Math.trunc(adjusted)),absorbed=Math.min(t.shield,amount);
  if(!downfall&&t.hero.key==='firstbishop'){
   const option=this.option(t,'cwp');
   if(this.time-t.passiveTime>=option.CoolTime){
    t.passiveTime=this.time;
    for(const ally of this.team(t))if(ally.hero.spec.ElementalType==='Fire')this.buff(ally,option.BuffName,t);
   }
  }
  consumeEquipmentShield(t,absorbed);
  t.shield-=absorbed;t.hp=Math.max(0,t.hp-amount+absorbed);u.metrics.damage+=amount;
  this.addAggro(u,t,amount);
  if(t.hero.key==='forestelf')t.forestElfBuffAt=this.time+this.option(t,'special').RequireTime;
  this.emit('damage',{unit:t.id,source:u.id,amount,critical,damageType:type,damageSourceType:sourceType});
  if(t.hp>0&&event.ailment)this.applyAilment(t,event.ailment,event.forceAilment,event.ailmentRatio??1,u);
  if(t.hp>0&&!t.pendingAilment&&event.stun>0&&(event.stunFactor??0)-(t.hero.spec.StunDefense??0)>=1&&!(t.ailment?.until>this.time)){
   if(t.stunUntil>this.time)t.stunUntil=Math.max(t.stunUntil,this.time+event.stun);
   else t.pendingStun=event.stun;
  }
  if(t.hp===0){
   t.pendingAilment=null;
   t.pendingStun=null;
   t.death={at:this.time};
   this.cancelAction(t,'death');
   applyRosterBattleLeave(this,t);
   this.emit('death',{unit:t.id});
  }
  onEquipmentDamage(this,u,t,{equipmentProc:event.equipmentProc,passive});
  if(u.hp>0&&u.hero.key==='legendaryhero'&&!passive&&this.time-u.lastSpecial>=1){
   u.lastSpecial=this.time;
   this.buff(u,this.option(u,'special').OnHitBuffName,u);
  }
  if(event.equipmentProc||dot)return amount;
  if(u.hero.key==='villainredhood'&&!passive&&this.time-u.passiveTime>=1){
   u.passiveTime=this.time;this.buff(u,this.option(u,'special').BuffName,u);
  }
  if(t.hp>0&&t.hero.key==='succubusnoble'&&!passive){
   const special=this.option(t,'special');
   if(this.time-(t.succubusDefendedAt??-Infinity)>=special.CoolTime){
    t.succubusDefendedAt=this.time;this.buff(u,special.DebuffName,t);
   }
   if(this.time-t.passiveTime>=special.CoolTimeForSelf){
    t.passiveTime=this.time;this.buff(t,special.BuffName,t);
   }
  }
  return amount;
 }
 seiraWeaponTrigger(u){
  const option=this.option(u,'cwp'),party=this.team(u);
  for(const ally of party)this.buff(ally,option.DefBuffName,u);
  if(this.time<(u.seiraShieldReadyAt??0)||!party.some(ally=>ally.hp/ally.maxHp<=option.HpRatio))return;
  u.seiraShieldReadyAt=this.time+option.CoolTime;
  for(const ally of party)this.buff(ally,option.ShiledBuffName,u,Math.fround(Math.fround(ally.maxHp)*Math.fround(option.ShiledAmount)));
 }
 secondBishopTrigger(u,optionId,info,origin,kind){
  const native=u.resource.native,row=this.optionById(u,optionId);
  const graph=native.graphs[row?.GraphName];
  if(!graph)return;
  if(optionId===320689){
   if(this.time-u.lastSpecial<row.CoolTime)return;
   u.lastSpecial=this.time;
  }
  const target=this.get(info.target?.combatId);
  const current=target?.hp>0?target:this.get(u.targetId)??this.enemies(u)[0];
  if(!current)return;
  const targetPosition=info.position?.map((n,i)=>n+origin[i]-u.position[i]);
  const options=this.context(u,current);
  const live={position:id=>{const v=this.get(id);return v?.hp>0?relative(v.position,u.position):null;},
   dispatchStageOption:()=>true,
   onEvents:events=>{
    for(const event of events){
     const reader=this.get(event.target);
     if(event.type==='ApplyDamage'&&reader?.hp>0)this.damage(u,reader,event,kind);
     if(event.type==='ApplyBuff'&&reader?.hp>0)this.buff(reader,event.name,u,event.level);
     if(event.type==='PublishTriggerOption'&&event.optionId===310689)
      this.secondBishopTrigger(u,310689,event.info,u.position,kind);
    }
   }};
  const module=runActionGraph(graph,u.resource.index,{...options,action:row,
   optionTrigger:{...info,position:targetPosition},damageSourceType:'Option',modifierScale:()=>1,live,headless:true});
  module.next();
 }
 ailmentResistance(unit,kind){
  const base=Math.fround(unit.hero.spec[ailmentResistanceFields[kind]]??0);
  let modifier=0;
  for(const buff of unit.buffs.values()){
   if(buff.expires<=this.time||buff.spec.ClassName!=='AilmentResistanceScale')continue;
   const type=lower(buff.spec.AilmentType);
   if(type==='all'||type===kind)modifier=Math.fround(modifier+magnitude(buff.spec,'Resist',buff.level)*buff.stacks);
  }
  // ColosseumModifier leaves the base unchanged. DamageCalculator multiplies
  // that base by the active resistance modifier before capping it at 1.
  return Math.min(1,Math.fround(base+Math.fround(base*modifier)));
 }
 applyAilment(t,info,force,ratio,u){
  const kind=lower(info.kind||info.AilmentType);if(!(kind in t.gauges))return;
  if(!force&&t.ailment?.kind===kind&&t.ailment.until>this.time)return;
  // FillAilmentGauge scales the hit before CalculateAilmentsOnly evaluates resistance.
  const gauge=Math.fround((info.gauge??0)*ratio);
  const incoming=force?gauge:Math.fround(gauge*Math.fround(1-this.ailmentResistance(t,kind)));
  t.gauges[kind]=Math.fround(t.gauges[kind]+incoming);
  if(!(t.gauges[kind]>=100))return;
  t.gauges[kind]=0;
  if(kind==='poison')applyPoisonAilment(this,t,u,info);
  t.pendingAilment={kind,source:u.id};
 }
 enterPendingAilment(t){
  const pending=t.pendingAilment;
  if(!pending)return;
  const {kind,source}=pending;
  t.pendingAilment=null;
  t.ailment={kind,at:this.time,until:this.time+this.roster.battleConstants.commonAilmentDuration,source,facing:t.facing};
  t.stunUntil=Math.max(t.stunUntil,t.ailment.until);
  this.cancelAction(t,kind);
  t.refreshTarget=true;t.followPath=null;
  t.attackWindow=0;t.staminaIdle=null;t.blockEscape=null;this.stopFleeing(t);t.moving=false;
  if(t.hero.key==='legendaryhero'){
   const special=this.option(t,'special');
   for(const ally of this.team(t))this.buff(ally,special.OnAilmentBuffName,t);
  }
  for(const rie of this.team(t).filter(v=>v.hero.key==='summerrie')){
   for(const ally of this.team(rie))this.buff(ally,this.option(rie,'special').BuffName,rie);
  }
  this.emit('ailment',{unit:t.id,kind,source});
 }
 enterPendingStun(t){
  const duration=t.pendingStun;
  if(!duration)return;
  t.pendingStun=null;
  if(t.ailment?.until>this.time)return;
  t.stunAt=this.time;
  t.stunUntil=this.time+duration;
  this.cancelAction(t,'stun');
  t.readyAt=this.time;
  t.attackWindow=0;
  t.staminaIdle=null;
  this.stopFleeing(t);
  t.moving=false;
 }
 emit(type,detail){this.onEvent?.({type,time:this.time,...detail});}
 schedule(at,fn){
  let low=0,high=this.pending.length;
  while(low<high){
   const mid=(low+high)>>1;
   if(this.pending[mid].at<=at)low=mid+1;else high=mid;
  }
  this.pending.splice(low,0,{at,fn});
 }
 context(u,target){
  const n=u.resource.native,ordered=[target,...this.enemies(u).filter(e=>e!==target)],origin=u.position.slice();
  const seed=this.seedActions?mixBattleSeed(this.seed+Math.imul(this.sequence+1,0x9e3779b9)):defaultBattleSeed;
  const groundPosition=([x,,z])=>[x,this.arenaHeightAt(x+origin[0],z+origin[2])-origin[1],z];
  const nativeOptions=n.heroOptionIds[u.hero.spec.Name];
  const optionIds=[...(u.hero.key==='invaderknight'&&u.bethDarkBall===false?nativeOptions.filter(id=>id!==bethDarkBallOptionId):nativeOptions),
   ...n.weapons[u.hero.profile.weaponByAppearance[u.hero.spec.Name]].optionIds];
  return {native:n,ownerId:u.id,isLeader:u.leader,ownerElement:u.hero.spec.ElementalType,hpRatio:u.hp/u.maxHp,maxHp:u.maxHp,maxHpById:Object.fromEntries(this.units.map(e=>[e.id,e.maxHp])),buffStacks:Object.fromEntries([...u.buffs.values()].map(b=>[b.name,b.stacks])),targetPosition:relative(target.position,origin),secondaryTargets:ordered.slice(1).map(e=>relative(e.position,origin)),targetIds:ordered.map(e=>e.id),targetElements:ordered.map(e=>e.hero?.spec.ElementalType),targetHpRatios:ordered.map(e=>e.hp/e.maxHp),direction:target.id===null?u.facing:resolveFacing('auto',target.position,origin),stamina:u.stamina,optionIds,allies:this.team(u).filter(e=>e!==u).map(e=>({combatId:e.id,position:relative(e.position,origin),elementalType:e.hero.spec.ElementalType,isLeader:e.leader,hpRatio:e.hp/e.maxHp})),activeBuffs:[...u.buffs.values()].filter(b=>b.expires>this.time).map(b=>b.name),skillLevel:u.hero.weapon.skill.levels.at(-1),attackToDps:1,seed,headless:this.headless,exclusiveWeapon:true,groundPosition};
 }
 continueTriggerCombo(u,finished){
  if(finished.kind!=='basic'||!usesMeleePreparation(u)||this.manual&&u.team===0||u.reposition||u.followPath)return false;
  const target=this.get(u.targetId);
  if(!target||target.hp<=0||!canAct(u,this.time))return false;
  if(u.leader&&u.weaponMana>=u.weaponManaCost&&!this.hasSilence(u))return false;
  const style=this.battleStyle(u);
  const comboLength=(style.ClassBattleActions||style.ManualBattleActions).length;
  // Both melee trigger and InvaderKnight action-finish events advance the current combo.
  if(u.combo>=comboLength*(u.hero.ai.MaxComboCycle??1))return false;
  return this.perform(u,'basic',false,target,true);
 }
 perform(u,kind,force=false,target=null,comboContinuation=false,prepared=false){
  const canInterrupt=kind==='support'&&supportCanInterrupt.has(u.action?.kind)||
   (kind==='role'||kind==='cwp')&&u.action?.persistentEnded;
  const interrupted=canInterrupt?u.action:null;
  if(u.hp<=0||u.action&&!interrupted||!force&&!canAct(u,this.time))return false;
  if(kind==='myth')return false;
  if(!force&&(kind==='cwp'?u.weaponMana<u.weaponManaCost:kind!=='basic'&&this.time+1e-9<u.cooldowns[kind]))return false;
  if(kind==='cwp'&&!u.leader&&!force)return false;
  if(kind==='cwp'&&this.hasSilence(u)&&!force)return false;
  const extraRound=kind==='basic'&&this.dabinExtraRound(u);
  const continuing=kind==='basic'&&this.isPersistentAttack(u);
  const startsStaminaAttack=kind==='basic'&&!force&&!continuing&&usesStaminaAttackState(u);
  const chargeAttack=kind==='basic'&&usesChargeState(u);
  if(kind==='basic'&&!startsStaminaAttack&&
     (continuing&&!force&&u.persistentInputEnded||!extraRound&&!hasAttackStamina(u)))return false;
  const explicitTarget=target,locked=target??this.target(u);
  const source=this.actionBy(u,kind);if(!locked||!source)return false;
  if(kind==='role'&&source.Role==='Charge'&&u.roleUses===0&&!force)return false;
  if(kind==='support'&&!force&&(!this.canChain(u,locked)||this.partyChainActive(this.team(u))))return false;
  // The AI tests the lane before handing control to the persistent action.
  const checkFiringLane=!continuing&&(kind==='basic'&&usesProjectileState(u)||
   (kind==='role'||kind==='cwp')&&(usesContinuousAttackState(u)||usesChargeState(u)));
  if(checkFiringLane&&!force&&!this.canAimProjectile(u,locked,u.position))return false;
  const a={...source};
  const mythIds=Array.isArray(a.MythOptionId)?a.MythOptionId:[a.MythOptionId];for(const id of mythIds){const row=this.optionById(u,id);if(row)Object.assign(a,row,{Name:source.Name});}
  if(source.Name==='ManualSummerAndroid')a.ModifierBase=source.ModifierBase*(1+(this.optionById(u,source.MythOptionId)?.ModifierBase??0));
  if(extraRound)Object.assign(a,this.optionById(u,320596),this.option(u,'special'),{Name:source.Name,StaminaPerAction:0});
  const graph=u.resource.native.graphs[a.GraphName];
  const checkRange=!force&&!continuing&&!comboContinuation&&!prepared;
  const checkMelee=kind!=='support'&&usesMeleePreparation(u);
  const rosterHittable=graph||!checkRange||canUseRosterAction(this,u,locked,kind,a);
  if(!rosterHittable&&!checkMelee)return false;
  target=force&&explicitTarget?explicitTarget:selectRosterActionTarget(this,u,kind,a,locked);
  if(kind==='role'&&u.hero.key==='fireharpy')target=null;
  // Native search without a match appends the current facing without a target.
  target??={id:null,position:u.position,hp:0,maxHp:1};
  const options=this.context(u,target);
  if(kind==='cwp'&&u.hero.key==='succubusnoble')options.direction=biancaWeaponFacing(this,u,a);
  options.manualControl=this.manual&&u.team===0;
  options.damageSourceType=actionDamageSources[kind];
  if(extraRound)options.dabinExtraRound=true;
  if(chargeAttack)options.chargePhase='hold';
  options.characterStamina=u.hero.spec.Stamina;options.breakAttack=u.stamina<=(a.StaminaPerAction||0);
  options.characterDps=this.aggroDps(u);
  options.characterMaxHp=this.maxHpWithoutModifier(u);
  if(u.hero.key==='bridge_driver'){
   options.hitCount=u.roleCharge??0;
   if(kind==='role'&&!force&&options.hitCount<a.UseCount)return false;
  }
  const noelRole=kind==='role'&&u.hero.key==='gnomedoctor';
  const holdout=noelRole&&this.hasBuff(u,noelHoldout);
  if(noelRole){
   if(!force&&!this.noelRoleAvailable(u,source))return false;
   options.initialVariables={is_holdout:holdout};
  }
  if(checkRange){
   const hittable=graph?graphActionHittable(graph,u.resource.index,{...options,action:a}):rosterHittable;
   if(checkMelee){
    // PrepareBattleAction dispatches to the melee state's bounds and movement gate.
    const gap=Math.fround(boundsDistance(u.position,locked.position));
    if(hittable){
     if(gap>Math.fround(.01)&&!hasClearMeleeLane(u,locked,this.units,this.bounds))return false;
    }else if(gap>=Math.fround(.2))return false;
   }else if(!hittable)return false;
   if(checkMelee){
    // The action is cached before LateUpdateHitCoolTime can make it available.
    u.preparedMelee={kind,elapsed:0,wait:Math.fround(u.hero.ai.WaitingAttackTime||.1)};
    // MeleeTrigger.ParseParameters defaults MinTargetDistance to one world unit.
    if(boundsDistance(u.position,locked.position)<=(u.hero.ai.MinTargetDistance??1))u.followPath=null;
    return true;
   }
  }
  if(chargeAttack&&!force&&!continuing){
   const {ChargeMinDelay:min,ChargeMaxDelay:max}=u.hero.ai;
   u.chargeLimit=Math.fround(min+(max-min)*this.rng.nextFloat());
   this.beginPersistentAttack(u,u.chargeLimit);
   u.followPath=null;
   return true;
  }
  if(startsStaminaAttack){
   u.followPath=null;
   if(hasAttackStamina(u)){
    // BeginBattleAction arms the action. Its next update attempts the first shot.
    this.beginPersistentAttack(u,u.hero.ai.AttackLifeTime);
   }else{
    // PersistentBattleAction enters AIIdleSubStateNew for the remaining refill time.
    const refill=this.roster.battleConstants.staminaRefillPerSecond;
    const remaining=Math.fround(Math.fround(u.staminaMax-u.stamina)/Math.fround(refill));
    u.staminaIdle={duration:Math.fround(Math.fround(u.hero.ai.IdleTime??0)+remaining),
     elapsed:Math.fround(this.frameDelta)};
   }
   return true;
  }
  let module;
  const projectileWalls=graph&&this.bounds.walls?.map(w=>({...w,center:relative(w.center,u.position)}));
  if(graph){module=interpretActionGraph(graph,u.resource.index,{...options,action:a,projectileWalls,liveProjectileEffects:!!this.projectileEffects});module.id=kind;}
  else module=this.luaModule(u,kind,a,options,target);
  if(!module||!Number.isFinite(module.actor.end))throw Error('原生动作未能生成：'+a.Name);
  if(interrupted)this.cancelAction(u,kind);
  u.preparedMelee=null;
  if(prepared)u.followPath=null;
  const start=this.time,origin=u.position.slice(),end=Math.max(.05,module.actor.end),token=++this.sequence;
  const movingAttack=kind==='basic'&&u.hero.ai?.IsMovingAttack;
  const movementControl=graph&&module.graphTrace?.events.find(e=>e.type==='SetIsControllingCharacter'&&e.time===0);
  // GraphBaseAction starts with IsControllingCharacter cleared. Nodes may enable it.
  const controlsMovement=movementControl?.controlsMovement??(!graph&&!module.movementRelease);
  u.facing=options.direction;
  const runtimeDash=!!graph&&module.graphTrace.events.some(event=>event.type==='PlayDash');
  const runtimeGraphMove=graph?.nodes.some(node=>/\.(ExecuteLerpMove|ExcuteInstantMove)$/.test(node.$type));
  const activeAction=u.action={kind,source:a,module,start,end:start+end,origin,token,targetId:target.id,motion:[0,0,0],controlsMovement,runtimeDash,runtimeGraphMove,
   passCharacterCollision:module.passCharacterCollision};
  if(chargeAttack)activeAction.charge={elapsed:0,level:1,reverse:!!u.chargeReverse,forced:force};
  if(graph)activeAction.end=Infinity;
  u.readyAt=start+end;
  if(kind==='basic'){
   u.combo++;
   const remaining=Math.fround(module.graphTrace?.stamina?.after??u.stamina);
   activeAction.blocksStaminaRecovery=remaining<u.stamina;
   if(u.stamina>0&&remaining===0){
    u.staminaBreakElapsed=0;
    if(continuing&&usesStaminaAttackState(u))u.persistentInputEnded=true;
    this.emit('reload',{unit:u.id});
   }
   u.stamina=remaining;
   if(movingAttack&&!force&&!continuing)this.beginPersistentAttack(u,Math.max(end,u.hero.ai.AttackLifeTime));
  }else{u.attackWindow=0;u.staminaIdle=null;this.stopFleeing(u);}
  if(kind==='cwp'){
   this.recoverWeaponMana(u,-u.weaponManaCost);
   u.weaponManaRate=this.manaRefill(u);
  }
  else if(kind==='support'){
   u.cooldowns.support=start+(a.Cooltime??a.CoolTime??20);
   this.supportReadyAt[u.team]=start+.5;
   const team=this.team(u);
   for(const seira of team.filter(ally=>ally.hero.key==='bridge_messenger'))for(const ally of team){
    this.buff(ally,'buff_bridge_messenger_myth_cwp_option_0',seira);
    this.buff(ally,'buff_bridge_messenger_myth_cwp_option_1',seira);
   }
  }
  else if(kind==='role'&&(!noelRole||holdout)){
   const cooldown=this.roleCooldown(u,a);
   if(a.Role==='Charge'){
    u.roleUses=Math.max(0,(u.roleUses??a.UseCount)-1);
    u.roleRechargeAt??=start+cooldown;
   }else u.cooldowns.role=start+cooldown;
   if(u.hero.key==='bridge_driver')u.roleCharge=0;
  }
  const apply=event=>{
   if(event.type==='AttackRangeEnd')this.riskMap.remove(u,event.id);
   if(u.hp<=0&&!event.continueAfterDeath)return;const t=this.get(event.target)??u;
   if(event.type==='AttackRangeUpdate')this.riskMap.update(u,event.id,event.grids,event.value);
   if(event.type==='ApplyDamage')this.damage(u,t,event,kind);
   if(event.type==='ApplyBuff'&&t.hp>0)this.buff(t,event.name,u,event.level);
   if(event.type==='RemoveBuff')for(const[k,b]of u.buffs)if(b.name===event.name)u.buffs.delete(k);
   if(event.type==='ApplyHeal')this.heal(u,t,event.amount);
   if(event.type==='ApplyPartyRecoveryShield'){
    const amount=this.recovery(u)*event.multiplier;
    for(const ally of this.team(u))this.shield(u,ally,amount);
   }
   if(event.type==='ApplyAggro'&&event.target!=null)this.addAggro(u,t,event.amount,true,event.duration);
   if(event.type==='PublishTriggerOption'&&event.optionId===320677&&u.hero.key==='gnomedoctor'){
    const amount=Math.fround(Math.fround(this.recovery(u))*Math.fround(this.option(u,'special').HealMultiplier));
    for(const ally of this.team(u))this.shield(u,ally,amount);
   }
   if(event.type==='PublishTriggerOption'&&event.optionId===310695&&u.hero.key==='bridge_messenger')this.seiraWeaponTrigger(u);
   if(event.type==='PublishTriggerOption'&&u.hero.key==='secondbishop'&&[310689,320689].includes(event.optionId))
    this.secondBishopTrigger(u,event.optionId,event.info,origin,kind);
   if(event.type==='PublishTriggerOption'&&event.optionId===320698&&u.hero.key==='bridge_driver')u.bridgeDriverSpinning=event.info.integer>0;
   if(event.type==='CureAllDebuff')this.cure(t);
   if(event.type==='ResetAggro')for(const opponent of this.enemies(u))opponent.aggro.delete(u.id);
   if(event.type==='SetIsControllingCharacter'&&u.action?.token===token)u.action.controlsMovement=event.controlsMovement;
   if(event.type==='PlayDash'&&u.action?.token===token)activeAction.dash={...event};
   if(event.type==='PublishSyncAction'&&event.actionName==='GraphRole:GnomeDoctor'&&this.hasBuff(u,noelHoldout))u.holdoutHits+=event.info.integers?.[0]??0;
   if(event.type==='PublishSyncAction'&&event.actionName==='GraphRole:BridgeDriver')
    addBridgeDriverRoleCharge(this,u,event.info.integers?.[0]??0);
   if(event.type==='ChangeCrashBehaviour'&&u.action?.token===token)u.action.passCharacterCollision=event.passCharacters;
   if(event.type==='ChangeSupportCrashBehaviour'&&u.action?.token===token)u.action.supportCrashBehaviour=event.behaviour;
  };
  if(graph){
   const live={position:id=>{const body=this.get(id);return body?.hp>0?relative(body.position,origin):null;},
    moveOwner:(position,moveType)=>{
     if(u.hp>0&&u.action===activeAction){
      const destination=position.map((value,axis)=>value+origin[axis]);
      this.setUnitPosition(u,moveType.split(',').some(flag=>flag.trim()==='IgnoreCrash')?destination:moveCharacter(u,destination,this.units,this.bounds));
     }
     return relative(u.position,origin);
    },
    hpRatio:id=>{const body=this.get(id);return body?Math.fround(body.hp/body.maxHp):undefined;},
    hasBuff:(id,name)=>this.get(id)?.hp>0&&this.hasBuff(this.get(id),name),
    buffStack:(id,name)=>[...(this.get(id)?.buffs.values()??[])].find(buff=>buff.name===name&&buff.expires>this.time)?.stacks??0,
    cancelled:()=>activeAction.cancelled||u.hp<=0,
    ownerDead:()=>u.hp<=0,
    finishAction:()=>{activeAction.end=this.time;},
    projectileEffects:this.projectileEffects?.(u,origin,start,options),
    dispatchStageOption:id=>id===310695&&u.hero.key==='bridge_messenger'||id===320698&&u.hero.key==='bridge_driver'||
     u.hero.key==='secondbishop'&&[310689,320689].includes(id),
    walls:projectileWalls,
    onEvents:entries=>entries.forEach(apply)};
   const runner=runActionGraph(graph,u.resource.index,{...options,action:a,modifierScale:()=>this.actionDamageScale(u,kind),live,headless:true,liveProjectileEffects:!!this.projectileEffects});
   if(continuing&&usesStaminaAttackState(u)){
    // TryTriggerAction declares the shot during UpdateFrame, before AI LateUpdate.
    if(!runner.next().done)this.activeGraphs.add({runner,started:true});
   }else this.activeGraphs.add({runner,started:false});
  }else{
   for(const event of module.graphTrace?.events||[])this.schedule(start+Math.max(0,event.time),()=>{
    if(activeAction.cancelled)return;
    if(event.run){if(u.hp>0)event.run();}
    else apply(event);
   });
  }
  const trigger=kind==='support'?target.ailment:null;
  this.onAction?.(u,module,options);
  this.emit('action',{unit:u.id,kind,name:a.Name,target:target.id,...(trigger&&{triggerAilment:trigger.kind,ailmentSince:trigger.at})});
  return true;
 }
 hasBuff(u,name){return [...u.buffs.values()].some(b=>b.name===name&&b.expires>this.time);}
 dabinExtraRound(u){return u.hero.key==='sunyeo'&&this.hasBuff(u,this.optionById(u,320596).RoleBuffName);}
 noelRoleAvailable(u,source){
  return this.hasBuff(u,noelHoldout)?u.holdoutHits>=source.UseCount:u.hp/u.maxHp<=source.UsableHpRatio;
 }
 luaModule(u,kind,a,options,target){
  const module=this.headless?u.resource.combatModule(a,options):this.visualLuaModule(u,kind,options);
  if(rosterAction(this,u,kind,a,options,target,module))return module;
  const events=[];
  if(u.hero.key==='gnomedoctor'&&kind==='support'){
   events.push({time:a.AttackTiming,type:'ApplyDamage',target:target.id,modifier:a.TotalDpsMult,
    damageType:a.BaseDamageType,ailment:{kind:a.Connect,gauge:100},forceAilment:true});
   events.push({time:a.Duration,type:'ApplyPartyRecoveryShield',multiplier:a.HealMultiplier});
  }
  module.graphTrace={events,stamina:{before:u.stamina,after:u.stamina}};return module;
 }
 visualLuaModule(u,kind,options){
  // Visual timelines were recovered from these exact Lua source files by GTLibrary.
  const style=this.battleStyle(u),comboLength=(style.ClassBattleActions||style.ManualBattleActions).length;
  const modules=u.resource.modules(supportsShield(u.hero)?{...options,shield:!!u.stats.shieldItem}:options);
  let prefix=options.dabinExtraRound?'basic-bonus':kind==='basic'?`basic-${u.combo%comboLength+1}`:kind;
  if(kind==='basic'&&u.hero.key==='villainredhood'){
   prefix=u.stamina<=arabelleStaminaCost?'basic-2':this.time>=(u.launcherEnhancedAt??0)?'basic-enhanced':'basic-1';
  }
  if(options.chargePhase){
   const enhanced=options.chargeEnhanced??this.hasBuff(u,this.optionById(u,20350350).RoleBuffName),reverse=u.chargeReverse?'reverse-':'';
   const level=options.chargePhase==='hold'?'full':`lv${options.chargeLevel}`;
   prefix=`basic-charge-${enhanced?'enhanced-':''}${reverse}${level}`;
  }
  const visual=modules.find(m=>m.id===prefix)||modules.find(m=>m.id===kind)||modules.find(m=>m.id.startsWith(kind+'-'));
  if(!visual)throw Error('缺少原生 Lua 表现：'+prefix);
  const module={...visual,actor:structuredClone(visual.actor),tracks:visual.tracks.map(t=>({...t,link:{...t.link}}))};
  if(options.chargePhase&&visual.chargeState){
   const split=visual.chargeState.chargeDuration,holding=options.chargePhase==='hold';
   module.actor.clips=module.actor.clips.filter(clip=>holding?clip.start<split:clip.start>=split);
   module.tracks=module.tracks.filter(track=>holding?track.link.delay<split:track.link.delay>=split);
   if(holding){
    for(const clip of module.actor.clips)if(clip.end===split)clip.end=module.actor.end;
    for(const track of module.tracks)if(track.link.fxEnd===split)track.link.fxEnd=module.actor.end;
   }else{
    module.actor.end-=split;
    for(const clip of module.actor.clips){clip.start-=split;if(clip.end!=null)clip.end-=split;}
    for(const {link} of module.tracks){
     link.delay-=split;link.fxEnd-=split;
     if(link.motionPath)link.motionPath=link.motionPath.map(point=>({...point,time:point.time-split}));
    }
   }
   module.actor.graphPath=[{time:0,position:[0,0,0]}];
   module.duration=Math.max(module.actor.end,...module.tracks.map(track=>track.link.fxEnd));
  }
  return module;
 }
 canAimProjectile(u,target,from,following=false){
  const ai=u.hero.ai;
  if(ai.IsBlockedByWall===false)return true;
  if(following&&hasClearMovement(u,from,target.position,[],this.bounds))return true;
  // IsProjectileBlockedBetween uses the caster's horizontal box and an Obstacle mask.
  return hasClearProjectileLane(from,target.position,this.bounds.walls,ai.IsPenetrating,following?.05:.125);
 }
 moveForRange(u,target,dt){
  const ai=u.hero.ai;
  const projectile=usesProjectileState(u);
  const aiRange=projectile?(ai?.MaxTargetDistance||5):ai?.MinTargetDistance??.1;
  // Before the first stamina shot, the graph can require a closer position
  // than the AI state's outer following radius.
  const staminaGraph=usesStaminaAttackState(u)&&!this.isPersistentAttack(u)
   ?u.resource.native.graphs[this.actionBy(u,'basic')?.GraphName]:null;
  const chargeRange=usesChargeState(u)?chargeActionRange(this,u):undefined;
  const graphRange=graphActionBoundsRange(staminaGraph);
  const firingRange=chargeRange??graphRange;
  // The persistent projectile AI evaluates its moving attack's near and far
  // thresholds with GetDistanceBetween on the two combat bounds.
  const useBounds=chargeRange==null&&(!projectile||graphRange!=null||this.isPersistentAttack(u));
  const distanceToTarget=useBounds?position=>boundsDistance(position,target.position):position=>dist(position,target.position);
  const distance=distanceToTarget(u.position);
  const range=firingRange??aiRange;
  const from=u.position;
  const canAim=position=>!projectile||this.canAimProjectile(u,target,position,true);
  if(distance<=range+(firingRange==null?1e-5:0)&&canAim(from)){u.followPath=null;return false;}
  const direction=normalize(relative(target.position,from));
  const approach=from.map((value,axis)=>value+direction[axis]*Math.max(0,distance-range));
  const prior=u.followPath;
  // AIFollowingSubState accumulates frame deltas as floats and resets in Replan.
  if(prior)prior.elapsed=Math.fround(prior.elapsed+dt);
  if(!prior||prior.target!==target.id||prior.range!==range||prior.elapsed>followingReplanInterval){
   // Both native following states attach CostOfTile only for the Player entity group.
   const pathRisk=u.team===0?position=>this.riskMap.riskAt(u.team,position):()=>0;
   u.followPath={target:target.id,range,elapsed:0,
    points:findApproachPath(u,target,range,this.bounds,pathRisk,projectile?canAim:undefined,distanceToTarget)};
   // The update returns after requesting a new path. Its next update sends movement.
   return true;
  }
  const points=u.followPath.points;
  const speed=Math.fround(this.moveSpeed(u,'IsDashFollowing'));
  let remaining=Math.fround(speed*Math.fround(dt)),endpoint=from;
  // Both native following substates can advance their waypoint cursor multiple times in one update.
  const waypoints=points.length?points:[approach];
  for(let index=u.followPath.nextPoint??0;index<waypoints.length;index++){
   const waypoint=waypoints[index];
   const x=Math.fround(waypoint[0]-endpoint[0]),z=Math.fround(waypoint[2]-endpoint[2]);
   const length=Math.fround(Math.sqrt(Math.fround(Math.fround(x*x)+Math.fround(z*z))));
   if(length>1e-5){
    if(length>=remaining){
     endpoint=[Math.fround(endpoint[0]+Math.fround(Math.fround(x/length)*remaining)),from[1],
      Math.fround(endpoint[2]+Math.fround(Math.fround(z/length)*remaining))];
     break;
    }
    endpoint=waypoint;
    // The native loop carries the length of the consumed segment into the next segment.
    remaining=length;
   }
   u.followPath.nextPoint=index+1;
  }
  const step=dist(from,endpoint);
  if(step<=1e-5)return true;
  const heading=normalize(relative(endpoint,from));
  // Straight-projectile following passes IsPenetrating as the anticipatory steering flag.
  const drive=!projectile||ai.IsPenetrating?steerAroundContact(u,target,heading,this.units,this.bounds):heading;
  this.pendingAIMoves.push({unit:u,direction:drive,step,follow:u.followPath,target});
  return true;
 }
 dispatchAIMoves(){
  // Toolbox.Updated drains MessageSystem.Send before the next AI LateUpdate.
  // Atomic moves enqueue MoveBlockedEvent behind the moves already waiting for delivery.
  const blocked=[];
  for(const move of this.pendingAIMoves){
   const {unit,direction,step,follow,target,reposition,keepFacing,facing}=move;
   if(!canAct(unit,this.time)||unit.action?.controlsMovement)continue;
   const from=unit.position;
   const requested=[Math.fround(from[0]+Math.fround(direction[0]*step)),from[1],
    Math.fround(from[2]+Math.fround(direction[2]*step))];
   const collision=follow||reposition?{}:null;
   this.setUnitPosition(unit,follow?moveFollowingCharacter(unit,requested,this.units,this.bounds,collision):
    moveCharacter(unit,requested,this.units,this.bounds,collision));
   const moved=dist(from,unit.position)>1e-5;
   if(moved){
    unit.moving=true;
    if(unit.action){
     unit.action.motion[0]+=unit.position[0]-from[0];
     unit.action.motion[2]+=unit.position[2]-from[2];
    }else if(!keepFacing)unit.facing=facing??resolveFacing('auto',requested,from);
   }
   const waypoint=reposition?.waypoints[reposition.next];
   if(waypoint&&unit.reposition===reposition&&dist(unit.position,waypoint)<1e-5)reposition.next++;
   const blocker=collision?.hit?.unit;
   if(!blocker||dist(requested,unit.position)<=1e-5)continue;
   blocked.push({unit,follow,target,reposition,blocker,requested,from,position:unit.position,blockerPosition:blocker.position});
  }
  this.pendingAIMoves.length=0;
  for(const {unit,follow,target,reposition,blocker,requested,from,position,blockerPosition} of blocked){
   this.onMovementBlocked?.({time:this.time,unit:unit.id,blocker:blocker.id,target:target?.id??unit.targetId,
    mode:reposition?'reposition':'follow',requested,from,position,blockerPosition});
   if(!canAct(unit,this.time)||blocker.hp<=0)continue;
   if(reposition&&unit.reposition===reposition){
    unit.reposition=null;
    unit.followPath=null;
    this.stopFleeing(unit);
    unit.blockEscape={goal:positionAwayFromBlocker(unit,blocker,this.units,this.bounds),elapsed:0};
    continue;
   }
   if(!follow||unit.followPath!==follow||blocker.id===unit.targetId||
      this.attackBeforeChangingBlockedTarget(unit,this.get(unit.targetId)))continue;
   // IsMoveBlockTarget updates the lock when the notification is delivered.
   this.selectTarget(unit,blocker,'movementBlocked');
   if(usesMeleeTriggerState(unit)){
    follow.target=blocker.id;
    unit.followPath=follow;
   }else unit.followPath={target:blocker.id,range:null,elapsed:0,points:[]};
  }
 }
 attackBeforeChangingBlockedTarget(unit,target){
  if(unit.hero.key!=='invaderknight'||unit.action||!canAct(unit,this.time))return false;
  // IsMoveBlockTarget tries attackActions[0] on the existing target before
  // falling back to the generic ChangeTargetCommand.
  const previousCombo=unit.combo;
  unit.combo=0;
  if(this.perform(unit,'basic',true,target))return true;
  unit.combo=previousCombo;
  return false;
 }
 moveSpeed(u,dashFlag) {
  const {spec,ai}=u.hero;
  const running=ai?.[dashFlag],capClass=running?'DashSpeedCap':'WalkSpeedCap';
  const action=u.action;
  // Native WalkSpeed and DashSpeed both include active IMovementAffectBattleAction modifiers.
  const actionScale=action?.module.movementScale?.(this.time-action.start)??action?.source.SpeedScale??1;
  const f=Math.fround;
  const scale=Math.max(0,f(f(1+this.buffValue(u,'SpeedScale','SpeedScale'))+f(actionScale-1)));
  let speed=f(f(running?spec.RunSpeed:spec.WalkSpeed)*scale);
  for(const {spec,expires} of u.buffs.values()){
   if(expires<=this.time||spec.ClassName!==capClass)continue;
   const cap=spec[capClass];
   if(cap>=0)speed=Math.min(speed,cap);
  }
  return speed;
 }
 moveAwayFromBlocker(u,dt){
  const phase=u.blockEscape;
  const from=u.position,gap=dist(from,phase.goal);
  if(gap<=1e-5){u.blockEscape=null;this.finishReposition(u);return;}
  phase.elapsed=Math.fround(phase.elapsed+Math.fround(dt));
  if(!u.action?.controlsMovement){
   const step=Math.min(gap,Math.fround(Math.fround(dt)*this.moveSpeed(u,null)));
   this.pendingAIMoves.push({unit:u,direction:normalize(relative(phase.goal,from)),step});
  }
  if(phase.elapsed>=1.5){u.blockEscape=null;this.finishReposition(u);}
 }
 finishReposition(u){
  u.reposition=null;
  if(usesMeleeComboState(u)){
   // OnFinishedRepositioningSubState enters AIIdleSubStateNew before OnTarget.
   this.enterTargetIdle(u);
   u.readyAt=Math.max(u.readyAt,u.targetSearchAt);
  }
  return false;
 }
 reposition(u,dt){
  const ai=u.hero.ai;
  const trigger=ai?.RepositionStartRisk??40;
  const phase=u.reposition;
  if(!phase){
   const risk=this.riskMap.riskAt(u.team,u.position);
   if(risk<trigger)return false;
   const min=ai?.RepositionMinDelay??0,max=ai?.RepositionMaxDelay??.2;
   const duration=ai?.RepositionCooltime??1;
   u.reposition={start:this.time+min+(max-min)*this.rng.nextFloat(),expires:duration<0?Infinity:this.time+duration,
    depth:(ai?.RepositionSearchDepth??7)+Math.trunc(risk/riskPerAttack),goal:null,waypoints:[],next:0,replanAt:0};
   return true;
  }
  if(this.time>=phase.expires||phase.goal&&dist(u.position,phase.goal)<1e-5)return this.finishReposition(u);
  if(this.time<phase.start)return true;
  if(phase.next===phase.waypoints.length){
   const risk=this.riskMap.riskAt(u.team,u.position);
   phase.goal=risk>trigger?this.riskMap.nextPosition(u,this.bounds,phase.depth,ai?.RepositionSatisfyRisk??10,this.rng):null;
   if(!phase.goal)return this.finishReposition(u);
   phase.replanAt=0;
  }
  if(this.time>=phase.replanAt){
   const goal=phase.goal;
   phase.waypoints=findApproachPath(u,{position:goal},0,this.bounds,()=>0,undefined,position=>dist(position,goal));
   phase.next=0;
   phase.replanAt=this.time+.1;
  }
  const next=phase.waypoints[phase.next],from=u.position;
  if(!next)return this.finishReposition(u);
  const heading=normalize(relative(next,from));
  // AIRepositioningNewSubState probes one unit ahead and adds 0.75 of the avoidance vector.
  const drive=steerAroundContact(u,null,heading,this.units,this.bounds,.75);
  const step=Math.min(dist(from,next),dt*this.moveSpeed(u,'RepositionDash'));
  this.pendingAIMoves.push({unit:u,direction:drive,step,reposition:phase,facing:resolveFacing('auto',next,from)});
  return true;
 }
 isPersistentAttack(u){
  return u.attackWindow>0&&(usesContinuousAttackState(u)||u.attackWindow>this.time||u.action?.kind==='basic');
 }
 beginPersistentAttack(u,duration){
  u.attackWindow=this.time+duration;
  u.attackElapsed=0;
  u.persistentInputEnded=false;
 }
 endPersistentAttack(u,refreshTarget){
  u.attackWindow=0;
  u.readyAt=this.time;
  u.followPath=null;
  if(refreshTarget)u.refreshTarget=true;
  this.stopFleeing(u);
  if(u.action?.kind==='basic')u.action.persistentEnded=true;
 }
 updateChargeAttack(u,dt){
  const action=u.action,charge=action?.charge;
  if(!action){
   const locked=this.get(u.targetId);
   if(this.isPersistentAttack(u)&&locked?.hp>0)this.perform(u,'basic',false,locked);
   return;
  }
  if(!charge||!canAct(u,this.time))return;
  charge.elapsed=Math.fround(charge.elapsed+Math.fround(dt));
  if(!action.persistentEnded){
   action.module.updateChargeAim();
   if(charge.elapsed>=Math.fround(action.source.ChargeDurations[1]))charge.level=2;
   if(!charge.forced||charge.elapsed<action.source.MaxChargeDuration)return;
  }
  const release=action.module.releaseCharge(charge.elapsed,charge.level);
  u.facing=resolveFacing('auto',release.direction,[0,0,0]);
  action.charge=null;
  action.start=this.time;
  action.end=this.time+action.source.AttackDuration;
  action.origin=u.position.slice();
  action.motion=[0,0,0];
  action.targetId=release.target?.id??null;
  action.controlsMovement=true;
  action.dash=release.dash;
  if(!this.headless){
   const options={...this.context(u,release.target??{id:null,position:u.position,hp:0,maxHp:1}),direction:u.facing,
    chargePhase:'release',chargeLevel:charge.level,chargeEnhanced:release.enhanced};
   action.module=this.visualLuaModule(u,'basic',options);
   this.onAction?.(u,action.module,options);
  }
  u.chargeReverse=!charge.reverse;
 }
 stopFleeing(u){
  if(!u.fleePhase)return;
  if(!u.fleePhase.backMove)this.fleePool.push(u.fleePhase);
  u.fleePhase=null;

 }
 canEnterFleeingState(u){
  return this.isPersistentAttack(u)||usesMeleeTriggerState(u)&&u.action?.kind==='basic';
 }
 fleeCloseTarget(u,target){
  if(!this.canEnterFleeingState(u))return false;
  if(u.fleePhase)return true;
  const ai=u.hero.ai,from=u.position;
  if(u.followPath||boundsDistance(from,target.position)>=(ai.MinTargetDistance??0))return false;
  const floors=this.bounds.floorHeights;
  const heightAt=([x,,z])=>floors.get(`${gridCoordinate(x)},${gridCoordinate(z)}`)??0;
  const backMove=!!floors&&heightAt(from)!==heightAt(target.position);
  if(backMove&&usesMeleeTriggerState(u))return false;
  const duration=backMove ? .2 : ai.FleeingDuration??0;
  if(!duration)return false;
  if(backMove){
   // AIBackMoveSubState samples one angle around the facing saved on entry.
   const angle=(.5+this.rng.nextFloat())*Math.PI;
   const [x,,z]=facingDirection[u.facing];
   const cosine=Math.cos(angle),sine=Math.sin(angle);
   u.fleePhase={backMove,direction:[x*cosine+z*sine,0,z*cosine-x*sine]};
  }else{
   // AIFleeingSubStateNew reuses its direction and redirection timer through the state pool.
   u.fleePhase=this.fleePool.pop()??{elapsed:0,direction:null};
  }
  u.fleePhase.duration=Math.fround(duration);
  u.fleePhase.activeElapsed=0;
  this.emit('evade',{unit:u.id,target:target.id,duration});
  return true;
 }
 updateFleeing(u,dt){
  const phase=u.fleePhase;
  if(!phase)return;
  const target=this.get(u.targetId);
  if(!target||target.hp<=0||!canAct(u,this.time)||!this.canEnterFleeingState(u)){
   this.stopFleeing(u);
   return;
  }
  const delta=Math.fround(dt);
  phase.activeElapsed=Math.fround(phase.activeElapsed+delta);
  if(!phase.backMove)phase.elapsed=Math.fround(phase.elapsed+delta);
  if(!u.action?.controlsMovement){
   // Both the flee probe and the AtomicMoveEvent use the action-adjusted stats speed.
   const speed=this.moveSpeed(u,phase.backMove?null:'IsDashFleeing');
   if(!phase.backMove&&phase.elapsed>1.5){
    const probe=Math.fround(Math.fround(Math.fround(speed)*1.5)+Math.fround(.1));
    phase.direction=selectFleeDirection(u,target,probe,this.units,this.bounds);
    phase.elapsed=0;
   }
   if(phase.direction&&(phase.direction[0]||phase.direction[2])){
    const step=Math.fround(Math.fround(speed)*delta);
    this.pendingAIMoves.push({unit:u,direction:phase.direction,step,keepFacing:phase.backMove});
   }
  }
  // MonsterAISubState invokes its last OnUpdateFrame before notifying the parent.
  if(phase.activeElapsed>=phase.duration)this.stopFleeing(u);
 }
 moveDuringPersistentAttack(u,target,dt){
  // The moving-attack late update runs the active substate after the AI state callback.
  // The stamina-recovery idle substate is a separate type and skips the near-target idle handler.
  if(u.fleePhase||!(usesStaminaAttackState(u)&&u.persistentInputEnded)&&this.fleeCloseTarget(u,target)){
   this.updateFleeing(u,dt);
   return true;
  }
  if(u.followPath)return this.moveForRange(u,target,dt);
  // Only the base persistent controller checks the far boundary in its attacking idle state.
  if(!usesPersistentAttackState(u)||
     Math.fround(boundsDistance(u.position,target.position))<=(u.hero.ai.MaxTargetDistance??Infinity))return false;
  u.refreshTarget=true;
  const selected=this.target(u);
  return selected?this.moveForRange(u,selected,dt):false;
 }
 tick(dt){
  if(this.state!=='running')return;
  this.frameDelta=dt;
  this.time+=dt;
  for(const u of this.units)u.moving=false;
  this.dispatchAIMoves();
  for(const u of this.units){
   for(const buff of u.buffs.values()){
    const queue=buff.stackExpirations;
    if(!queue||!(queue[0]<this.time))continue;
    while(queue[0]<this.time)queue.shift();
    buff.stacks=Math.min(buff.spec.StackCap||1,queue.length);
   }
   const action=u.action;
   if(u.hp>0&&action?.module.sampleAim&&this.time-dt<action.start+action.module.aimUntil)action.module.sampleAim();
  }
  while(this.pending[0]?.at<=this.time+1e-8){const e=this.pending.shift();e.fn();}
  this.riskMap.updatePositions(this.units);
  for(const graph of this.activeGraphs){
   if(!graph.started){
    graph.started=true;
    if(graph.runner.next().done){this.activeGraphs.delete(graph);continue;}
   }
   if(graph.runner.next(dt).done)this.activeGraphs.delete(graph);
  }
  for(const projectile of this.projectiles){
   if(projectile.bornAt<this.time&&projectile.update(dt))this.projectiles.delete(projectile);
  }
  for(const u of this.units)if(u.hp>0)tickPoisonAilment(this,u,dt);
  for(const u of this.units){
   if(u.hp<=0)continue;
   pruneEquipmentShield(u,this.time);
   for(const[k,b]of u.buffs)if(b.expires<=this.time)u.buffs.delete(k);
   if(u.hero.key==='forestelf')tickForestElfOption(this,u);
   if(u.roleRechargeAt!=null&&this.time+1e-9>=u.roleRechargeAt){
    const role=this.roleAction(u);
    u.roleUses=Math.min(role.UseCount,u.roleUses+1);
    if(u.roleUses<role.UseCount)u.roleRechargeAt+=role.CoolTime;
    else u.roleRechargeAt=null;
   }
   this.updateWeaponMana(u,dt);
   if(u.ailment?.until<=this.time)u.ailment=null;
   this.enterPendingAilment(u);
   this.enterPendingStun(u);
   this.updateStamina(u,dt);
   if(usesChargeState(u))this.updateChargeAttack(u,dt);
   if(!usesContinuousAttackState(u)&&!usesSupportTriggerState(u))this.updateFleeing(u,dt);
   if(u.action){
    const a=u.action,elapsed=this.time-a.start,path=a.runtimeDash||a.runtimeGraphMove?null:a.module.actor.graphPath;
    a.module.updateFrame?.(dt);
    // Lua routines can construct or reorient the dash at their own action frame.
    const dash=a.dash??a.module.dash;
    const p=path?sampleGraphPath(path,Math.min(elapsed,a.module.actor.end)):[0,0,0];
    const base=[a.origin[0]+p[0],0,a.origin[2]+p[2]];
    if(!a.runtimeGraphMove)this.setUnitPosition(u,moveCharacter(u,[base[0]+a.motion[0],0,base[2]+a.motion[2]],this.units,this.bounds));
    if(dash?.distance>0&&elapsed>=dash.delay&&elapsed-dt<dash.delay+dash.duration){
     const progress=Math.max(0,Math.min(1,(elapsed-dash.delay)/dash.duration));
     const distance=dash.distance*(1-(1-progress)**2);
     // ShortDashState integrates the current speed and keeps the prior integral after impact.
     const step=distance-(dash.integratedDistance??0);
     dash.integratedDistance=distance;
     if(step>0){
      const collision={},from=u.position,[dx,,dz]=dash.direction;
      this.setUnitPosition(u,advanceShortDash(u,dash,step,this.units,this.bounds,collision));
      const blocker=collision.hit?.unit;
      if(blocker&&collision.hit.time<1)this.onMovementBlocked?.({time:this.time,unit:u.id,blocker:blocker.id,
       target:a.targetId,mode:'shortDash',from,requested:[from[0]+dx*step,from[1],from[2]+dz*step],
       position:u.position,blockerPosition:blocker.position});
     }
    }
    if(this.time+1e-9<a.end){
     const target=this.get(u.targetId)??this.get(a.targetId);
     if(a.kind==='basic'&&!u.blockEscape&&target?.hp>0&&canAct(u,this.time)&&!(this.manual&&u.team===0)){
      if(usesMeleeComboState(u))this.fleeCloseTarget(u,target);
      // The native moving-attack callback updates its substate only while the AI can steer.
      else if(!usesStaminaAttackState(u)&&u.hero.ai?.IsMovingAttack&&!a.controlsMovement&&!this.reposition(u,dt)){
       if(usesContinuousAttackState(u)&&this.isPersistentAttack(u))this.moveDuringPersistentAttack(u,target,dt);
       else if(!this.fleeCloseTarget(u,target))this.moveForRange(u,target,dt);
      }
     }
     a.motion=[u.position[0]-base[0],0,u.position[2]-base[2]];
     continue;
    }
    u.action=null;
    a.module.onExit?.();
    if(a.kind==='role'&&u.hero.key==='bridge_driver')u.roleHitWindowEnd=this.time;
    if(this.continueTriggerCombo(u,a))continue;
    const persistentShot=a.kind==='basic'&&this.isPersistentAttack(u);
    if(!persistentShot)u.refreshTarget=true;
    this.enterTargetIdle(u);
    u.readyAt=usesMeleePreparation(u)?u.targetSearchAt??this.time:
     this.time+(persistentShot?0:u.hero.ai?.WaitingAttackTime||0);
   }
   if(!u.action&&usesStaminaAttackState(u)&&this.isPersistentAttack(u)&&canAct(u,this.time)&&!(this.manual&&u.team===0)){
    const locked=this.get(u.targetId);
    if(locked?.hp>0)this.perform(u,'basic',false,locked);
   }
  }
  this.trySupportActions();
  for(const u of this.units){
   if(!canAct(u,this.time)){u.preparedMelee=null;continue;}
   if(this.manual&&u.team===0)continue;
   if(u.blockEscape){this.moveAwayFromBlocker(u,dt);continue;}
   const staminaIdle=u.staminaIdle;
   if(staminaIdle){
    staminaIdle.elapsed=Math.fround(staminaIdle.elapsed+Math.fround(dt));
    if(staminaIdle.elapsed>=staminaIdle.duration){
     // AIIdleSubStateNew finishes by calling OnTarget. It reaches the attack check on the next frame.
     u.staminaIdle=null;
     u.refreshTarget=true;
     this.target(u);
    }
    continue;
   }
   const preparation=u.preparedMelee;
   if(preparation){
    const locked=this.get(u.targetId);
    if(!locked||locked.hp<=0){u.preparedMelee=null;this.enterTargetIdle(u);continue;}
    preparation.elapsed=Math.fround(preparation.elapsed+Math.fround(dt));
    if(preparation.elapsed>=preparation.wait){
     u.preparedMelee=null;
     this.perform(u,preparation.kind,false,locked,false,true);
    }else if(u.followPath)this.moveForRange(u,locked,dt);
    continue;
   }
   const weaponReady=u.leader&&u.weaponMana>=u.weaponManaCost&&!this.hasSilence(u);
   const persistent=this.isPersistentAttack(u);
   if(persistent&&usesChargeState(u)){
    const targetLost=this.get(u.targetId)?.hp<=0;
    const expired=u.attackElapsed>u.chargeLimit;
    if(expired||targetLost||weaponReady){
     this.endPersistentAttack(u,expired||targetLost);
     continue;
    }
   }
   if(persistent&&usesContinuousAttackState(u)){
    const locked=this.get(u.targetId);
    const targetLost=locked?locked.hp<=0:usesPersistentAttackState(u);
    const staminaAttack=usesStaminaAttackState(u),staminaReady=hasAttackStamina(u);
    if(staminaAttack&&locked?.hp>0&&!staminaReady)u.persistentInputEnded=true;
    const lifetime=Math.fround(u.hero.ai.AttackLifeTime);
    // The AI can end persistent input while the graph finishes its current shot.
    const expired=u.attackElapsed>lifetime;
    // CheckAttackingException requires IsAnyBattleActionActive to be false.
    const recovered=staminaAttack&&locked?.hp>0&&u.persistentInputEnded&&staminaReady&&!u.action&&
     u.attackElapsed>Math.fround(lifetime*Math.fround(.3));
    const role=u.hero.ai.IsAttackingExceptionRoleAction&&this.roleAction(u);
    const hitChargeReady=role?.Role==='HitCharge'&&this.time>=u.cooldowns.role&&(u.roleCharge??0)>=role.UseCount;
    if(targetLost||expired||recovered||weaponReady||hitChargeReady){
     // ResetAction ends persistent input. A successful higher priority action can cancel the current shot.
     this.endPersistentAttack(u,targetLost||expired||recovered);
     continue;
    }
   }
   const shot=u.action;
   if(shot?.kind==='basic'&&usesSupportTriggerState(u)){
    // SupportTriggerState.IsBattleActionActiveTime runs the idle test, then advances a fleeing substate.
    const target=this.get(u.targetId);
    if(!this.reposition(u,dt)&&target?.hp>0&&this.fleeCloseTarget(u,target))this.updateFleeing(u,dt);
   }
   if(shot?.kind==='basic'&&usesStaminaAttackState(u)&&u.hero.ai.IsMovingAttack&&!shot.controlsMovement){
    // ProjectileStateNew evaluates the attack window before updating its movement substate.
    const target=this.get(u.targetId);
    if(target?.hp>0&&!this.reposition(u,dt)){
     if(persistent)this.moveDuringPersistentAttack(u,target,dt);
     else this.moveForRange(u,target,dt);
    }
   }
   if(shot&&!shot.persistentEnded)continue;
   const repositioning=!shot&&this.reposition(u,dt);
   if(repositioning&&!persistent)continue;
   const target=this.target(u);if(!target)continue;
   if(this.time<u.readyAt){
    if(!repositioning&&u.hero.ai?.IsMovingAttack){
     if(persistent&&usesContinuousAttackState(u))this.moveDuringPersistentAttack(u,target,dt);
     else if(!this.fleeCloseTarget(u,target))this.moveForRange(u,target,dt);
    }
    continue;
   }
   if(u.hero.key==='gnomedoctor'&&this.time>=u.cooldowns.role&&this.noelRoleAvailable(u,this.roleAction(u))){this.perform(u,'role',false,target);continue;}
   const role=u.hero.key==='gnomedoctor'?null:this.roleAction(u);
   const roleReady=role&&this.time>=u.cooldowns.role&&(role.Role!=='Charge'||u.roleUses>0);
   const meleePreparation=usesMeleePreparation(u);
   const selectedPriorityAction=roleReady&&this.perform(u,'role',false,target)||
    weaponReady&&(!roleReady||!meleePreparation)&&this.perform(u,'cwp',false,target);
   if(selectedPriorityAction){
    // The late-update dispatcher starts or prepares the action before advancing a surviving follow substate.
    if(u.preparedMelee&&u.followPath)this.moveForRange(u,target,dt);
    continue;
   }
   if(u.action)continue;
   // A selected attack that fails the melee preparation gate leaves the AI following.
   if(meleePreparation&&(roleReady||weaponReady)){
    if(!this.fleeCloseTarget(u,target))this.moveForRange(u,target,dt);
    continue;
   }
   const attackWhileFollowing=!persistent&&(usesPersistentAttackState(u)||usesChargeState(u));
   if(attackWhileFollowing&&this.perform(u,'basic',false,target))continue;
   // The melee IsAttackSubState gate also includes normal follow for InvaderKnight.
   const regularAttackWhileFollowing=meleePreparation&&!!this.actionBy(u,'basic');
   if(regularAttackWhileFollowing&&this.perform(u,'basic',false,target)){
    if(u.preparedMelee&&u.followPath)this.moveForRange(u,target,dt);
    continue;
   }
   // Native GraphStaminaBattleAction is updated independently of the AI movement substate.
   const moving=repositioning||(persistent&&usesContinuousAttackState(u)
    ?this.moveDuringPersistentAttack(u,target,dt)
    :this.fleeCloseTarget(u,target)||this.moveForRange(u,target,dt));
   if(attackWhileFollowing||regularAttackWhileFollowing||persistent&&(usesChargeState(u)||usesStaminaAttackState(u))||moving&&!persistent)continue;
   this.perform(u,'basic',false,this.get(u.targetId)??target);
  }
  const alive=[0,1].map(t=>this.units.some(u=>u.team===t&&u.hp>0));
  for(const u of this.units)if(u.hp>0){
   if(u.attackWindow>0&&(usesContinuousAttackState(u)||usesChargeState(u)))u.attackElapsed=Math.fround(u.attackElapsed+Math.fround(dt));
   this.expireAggro(u);
  }
  if(!alive[0]||!alive[1]){this.finish();return;}
  // InGameTimer checks the previous elapsed value before advancing or publishing the completion alarm.
  const limit=Math.fround(this.duration);
  if(this.timerElapsed>=limit){this.timerElapsed=limit;this.finish();return;}
  this.timerElapsed=Math.fround(this.timerElapsed+Math.fround(dt));
 }
 finish(){
  const health=[0,1].map(team=>{
   const party=this.units.filter(u=>u.team===team);
   return party.reduce((total,u)=>total+u.hp,0)/party.reduce((total,u)=>total+u.maxHp,0);
  });
  this.winner=health[0]>health[1]?0:1;
  this.winnerHpRatio=health[this.winner];
  this.state='finished';
  this.pending.length=0;
  this.pendingAIMoves.length=0;
  this.activeGraphs.clear();
  this.projectiles.clear();
  for(const u of this.units)if(u.hp>0){
   this.cure(u);
   u.ailment=null;
   u.pendingAilment=null;
   u.pendingStun=null;
   u.stunAt=null;
   u.stunUntil=this.time;
   u.moving=false;
   u.action=null;
  }
  this.emit('finish',{winner:this.winner});
 }
 hasSilence(u){return [...u.buffs.values()].some(b=>b.expires>this.time&&b.spec.ClassName==='SilenceWeaponSkill');}
 clip(p){return [Math.max(this.bounds.minX,Math.min(this.bounds.maxX,p[0])),0,Math.max(this.bounds.minZ,Math.min(this.bounds.maxZ,p[2]))];}
}
export {ailmentNames};
