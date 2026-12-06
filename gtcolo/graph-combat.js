// Derived from GTLibrary graph-action.js; native graph logic retained.
import {effectLookup} from '/gtlibrary/gtfx/effect-lookup.js';
import {nativeVectorAngle,createGraphMirages} from '/gtlibrary/gtfx/graph-native-extensions.js';
import {graphEase} from '/gtlibrary/gtfx/graph-preview-helpers.js';
import {UnityRand} from '/gtlibrary/gtfx/native-random.js';
import {stepHomingProjectile} from '/gtlibrary/gtfx/native-projectile.js';
import {targetPositions,aimDirection} from '/gtlibrary/gtfx/targeting.js';
import {boundsDistance,overlapsGraphArea,shortDashPath,sortCylinderHits,sweepProjectile} from './movement.js';
import {stunFactors} from './native-combat-resources.js';
// Bounded interpreter for exported CharacterTool/VisualScripting action graphs.
// Node types and ports define behavior; graph/actor names are only resource keys.
const unwrap=v=>v&&typeof v==='object'&&'$content' in v?unwrap(v.$content):Array.isArray(v)?v.map(unwrap):v;
const vector=v=>Array.isArray(v)?v:[v?.x||0,v?.y||0,v?.z||0];
const add=(a,b,k=1)=>a.map((v,i)=>v+b[i]*k);
const length=v=>Math.hypot(...v);
const copy=v=>structuredClone(v);
// These object-pool prefabs declare ProjectileClassName 17 (HighAngleProjectile).
const highAngleProjectilePresets=new Set([
 'fx_m_gnome_doctor_proj','fx_m_gnome_doctor_myth_proj',
 'fx_m_gnome_doctor_proj_enhance','fx_m_gnome_doctor_myth_proj_enhance',
 'fx_m_summer_rie_role_proj','fx_m_summer_rie_myth_role_proj',
]);
const nodeKinds=new WeakMap(),compiledGraphs=new WeakMap(),effectMaps=new WeakMap(),nativeOptions=new WeakMap();
function kind(node){
 let type=nodeKinds.get(node);
 if(!type){type=node.$type.slice(node.$type.lastIndexOf('.')+1);nodeKinds.set(node,type);}
 return type;
}
function compileGraph(graph){
 let compiled=compiledGraphs.get(graph);
 if(compiled)return compiled;
 const nodes=new Map(graph.nodes.map(node=>[node.$id,node])),values=new Map(),controls=new Map(),byType=new Map();
 for(const node of graph.nodes){
  const type=kind(node);
  if(!byType.has(type))byType.set(type,[]);
  byType.get(type).push(node);
 }
 for(const edge of graph.connections){
  const from=edge.sourceUnit.$ref,to=edge.destinationUnit.$ref;
  if(edge.$type.endsWith('ValueConnection'))values.set(to+':'+edge.destinationKey,[nodes.get(from),edge.sourceKey]);
  else{
   const key=from+':'+edge.sourceKey;
   if(!controls.has(key))controls.set(key,[]);
   controls.get(key).push(nodes.get(to));
  }
 }
 const initialVars=Object.fromEntries(graph.variables.map(variable=>[variable.name,unwrap(variable.value)]));
 compiled={values,controls,byType,initialVars};compiledGraphs.set(graph,compiled);
 return compiled;
}
const passive=new Set(['PlaySound','PlayDefaultVoice','PlayCameraShake','SetIsControllingCharacter','SetIsRunCancelable','LockDirection','UnLockDirection','SetActionActive','SetOwnerDirection','SetAimPoint','SetupRoleParameter','ApplyHeal','ApplyAggro','SetCwpDarken','UnSetCwpDarken','SetSupportDarken','UnsetSupportDarken','ChangeSupportCrashBehaviour','CacheAudioSource','DisposeAudioSource','PlayCameraShakeFadeout','ChangeCrashBehaviour','SetLeaderDarken','UnsetLeaderDarken','SetCustomBattleStyleAnim','SetRoleChargeIcon','SetRoleIcon','DecreaseUseLeft','ResetAggro','ApplyDrainShield','PlayVoice','RecoverMana','CureAllDebuff']);
export function sampleGraphPath(samples,time){
 if(!samples?.length)return [0,0,0];
 let lo=0,hi=samples.length-1;
 while(lo<hi){const m=Math.ceil((lo+hi)/2);if(samples[m].time<=time)lo=m;else hi=m-1;}
 const a=samples[lo],b=samples[lo+1];if(!b||time<=a.time)return a.position.slice();
 return add(a.position,b.position.map((v,i)=>v-a.position[i]),Math.min(1,(time-a.time)/(b.time-a.time)));
}
export function interpretActionGraph(graph,index,options={}){
 const runner=runActionGraph(graph,index,options);
 let step=runner.next();
 while(!step.done)step=runner.next(1/60);
 return step.value;
}
export function graphActionHittable(graph,index,options){
 if(!compileGraph(graph).byType.has('IsHittable'))return true;
 return runActionGraph(graph,index,{...options,checkHittable:true}).next().value;
}
export function graphActionBoundsRange(graph){
 if(!graph)return undefined;
 const {byType,controls,values}=compileGraph(graph);
 const [root]=byType.get('IsHittable')??[];
 if(!root)return undefined;
 const [branch]=controls.get(root.$id+':Trigger')??[];
 if(!branch||kind(branch)!=='If')return undefined;
 const [comparison]=values.get(branch.$id+':condition')??[];
 if(!comparison||kind(comparison)!=='LessOrEqual'||values.has(comparison.$id+':b'))return undefined;
 const [distance]=values.get(comparison.$id+':a')??[];
 if(!distance||kind(distance)!=='GetBoundDistance')return undefined;
 const [subject,port]=values.get(distance.$id+':Current')??[];
 const [owner]=values.get(distance.$id+':Target')??[];
 if(subject!==root||port!=='OnHitTarget'||!owner||kind(owner)!=='GetOwner')return undefined;
 const range=unwrap(comparison.defaultValues?.b);
 return Number.isFinite(range)&&range>0?range:undefined;
}
export function* runActionGraph(graph,index,options={}){
 const random=options.random||new UnityRand(options.seed??12345);
 const {values,controls,byType,initialVars}=compileGraph(graph);
 const vars=copy(initialVars);
 Object.assign(vars,options.initialVariables);
 const optionIds=new Set(options.optionIds||[]),direction=aimDirection(options,options.direction||'right',options.initialPosition);
 const positions=options.targetIds?.length?[options.targetPosition,...(options.secondaryTargets??[])]:targetPositions(options,options.direction||'right');
 const targets=positions.map((position,id)=>({position,target:true,id,elementalType:options.targetElements?.[id]??options.targetElement??'None',combatId:options.targetIds?.[id],hpRatio:options.targetHpRatios?.[id]??1})),target=targets[0];
 let lockedTarget=options.targetIds?.[0]===null?null:target,actionDirection=direction;
 const owner={position:options.initialPosition?.slice()||[0,0,0],elementalType:options.ownerElement??'None',combatId:options.ownerId,hpRatio:options.hpRatio??1},tracks=[],clips=[],samples=[{time:0,position:owner.position.slice()}],events=[],cache=new Map(),outputs=new Map();
 const allies=(options.allies||[]).map(a=>({...a,ally:true}));
 let effects=effectMaps.get(index);
 if(!effects){effects=effectLookup(index.effects);effectMaps.set(index,effects);}
 let time=0,oldTime=-1e-7,dt=1/60,eventTime=0,routine=null,finished=false,end=0,dash=null,operations=0,checkResult;
 let inProjectileCallback=false;
 const alpha=[],sorting=[],mirageState=createGraphMirages();let alphaValue=1;
 const recent=[],optionCooldowns=new Map(),globalFired=new Set(),pending=[],buffs=new Set(options.activeBuffs||[]),spineSamples=[];
 const live=options.live;
 const precision=live?Math.fround:value=>value;
 const modifierScale=options.modifierScale;
 const syncPositions=()=>{
  if(!live)return;
  owner.position=live.position(owner.combatId)??owner.position;
  for(const target of targets){
   const position=live.position(target.combatId);
   if(position)target.position=position;
   target.absent=!position;
  }
 };
 const emitFrame=()=>{if(live&&events.length)live.onEvents(events.splice(0));};
 const moveOwner=(destination,moveType)=>{
  if(!live?.moveOwner){owner.position=destination;return;}
  emitFrame();
  owner.position=live.moveOwner(destination,moveType);
 };
 const staminaBefore=options.stamina??options.native?.battleDefaults?.maxStamina??200;let stamina=staminaBefore;
 let jump=null;let spineOffset=[0,0,0],spineAngle=0,syncInfo={positions:[],integers:[]},hitCount=options.hitCount??0;
 const native=options.native;
 let optionRows=nativeOptions.get(native);
 if(!optionRows){optionRows=new Map(Object.values(native?.options||{}).map(o=>[o.Id,o]));if(native)nativeOptions.set(native,optionRows);}
 function staticValue(key){const info=vars[key];let result=options.action?.[key]??info?.StaticData;
  for(const id of info?.OptionOverride||[])if(optionIds.has(id)&&optionRows.get(id)?.[key]!=null)result=optionRows.get(id)[key];
  if(result==null)throw Error('Missing graph static: '+key);return result;}

 const routines=Object.values(vars).filter(v=>v?.$type==='CharacterTool.ToolRoutine');
 for(const r of routines)Object.assign(r,{active:false,time:0,old:-1e-7,fired:new Set()});
 function input(n,key,fallback){const link=values.get(n.$id+':'+key);return link?value(link[0],link[1]):key in(n.defaultValues||{})?unwrap(n.defaultValues[key]):fallback;}
 function allInputs(n,suffix){return Array.from({length:n.InputCount||1},(_,i)=>input(n,`${i+1} ${suffix}`));}
 function selected(info,key){let result=info?.[key];for(const row of Array.isArray(info?.OptionalName)?info.OptionalName:[])if(optionIds.has(row.Key))result=row.Value;return result;}
 function bound(obj,pivot='Center'){const p=(obj?.position||target.position).slice();if(pivot==='Center')p[1]+=(options.centerHeight??.375);return p;}
 function value(n,port){
  if(!n)throw Error('Missing graph value node');
  const k=kind(n),v=(key,f)=>input(n,key,f),result=outputs.get(n.$id);
  if(result&&port in result)return result[port];
  switch(k){
   case 'Literal':return unwrap(n.value);
   case 'GetVariable':return vars[v('name')];
   case 'SetVariable':return vars[v('name')];
   case 'Vector3Sum':return Array.from({length:n.inputCount||2},(_,i)=>vector(v(String(i)))).reduce((a,b)=>add(a,b),[0,0,0]);
   case 'SelectOnInteger':return v(n.options.includes(v('selector'))?'%'+v('selector'):'default');
   case 'GetOwnerSpineOffset':return spineOffset.slice();
   case 'GetIsOwnerLocal':return true;
   case 'GetCharacterPosition':return (v('Target')?.position||target.position).slice();
   case 'GetListItem':return v('list',[])[v('index',0)];
   case 'Vector3Subtract':return add(vector(v('minuend')),vector(v('subtrahend')),-1);
   case 'CountItems':return v('collection',v('list',[]))?.length??0;
   case 'GetDirectionAt':return vector(v('TargetInfo',syncInfo).directions?.[v('Index',0)]??direction);
   case 'GetEffectPosition':{const t=v('PooledObject',cache.get(v('ManageKey')));return t?sampleGraphPath(t.link.motionPath||[{time:t.link.delay,position:t.link.graphPosition}],time):[0,0,0];}
   case 'GetOwnerLookDirection':return direction;
   case 'GetIsCharacterPartyLeader':return v('Target')===owner?!!options.isLeader:!!v('Target')?.isLeader;
   case 'Magnitude':return length(vector(v('Vector')));
   case 'ScalarLerp':return v('a')+(v('b')-v('a'))*Math.max(0,Math.min(1,v('t')));
   case 'GetDistanceFurtherBetween':return Math.max(0,length(add(vector(v('Current')),vector(v('Target')),-1))-v('Length',0));
   case 'GetDashSpeedFromDistance':return Math.min(v('MaxSpeed',Infinity),2*v('DashLength',0)/v('DashDuration',1));
   case 'GetIsCharacterElementalType':{const character=v('Target');return !!character&&character.elementalType===v('ElementalType');}
   case 'GetIsCostume':return options.costumeId===v('CostumeId');
   case 'DirectionRotateEuler':{let p=vector(v('Direction')).slice(),e=vector(v('Euler')).map(x=>x*Math.PI/180);for(const axis of [2,0,1]){const i=(axis+1)%3,j=(axis+2)%3,a=p[i],b=p[j];p[i]=a*Math.cos(e[axis])-b*Math.sin(e[axis]);p[j]=a*Math.sin(e[axis])+b*Math.cos(e[axis]);}return p;}
   case 'GetStickDirection':return vector(options.stickDirection??v('Default',[0,0,0]));
   case 'OnDeclareAction':case 'OnStartAction':return port==='Direction'?direction:port==='Target'?target:syncInfo;
   case 'OnSyncAction':return syncInfo;
   case 'GetTargetAt':return v('TargetInfo',syncInfo).targets?.[v('Index',0)]??target;
   case 'GetStatic':return staticValue(v('Key'));
   case 'GetMember':if(n.member.targetType==='UnityEngine.Transform'&&n.member.name==='position')return v('target')?.position?.slice();if(n.member.targetType==='UnityEngine.Vector3'){const constants={right:[1,0,0],left:[-1,0,0],up:[0,1,0],down:[0,-1,0],forward:[0,0,1],back:[0,0,-1],zero:[0,0,0],one:[1,1,1]};return constants[n.member.name]?.slice()??vector(v('target'))['xyz'.indexOf(n.member.name)];}break;
   case 'ScalarSubtract':return v('minuend')-v('subtrahend');
   case 'ScalarDivide':return v('dividend')/v('divisor');
   case 'ScalarSum':return Array.from({length:n.inputCount||2},(_,i)=>v(String(i),0)).reduce((a,b)=>a+b,0);
   case 'ScalarMinimum':return Math.min(...Array.from({length:n.inputCount||2},(_,i)=>v(String(i),Infinity)));
   case 'ScalarAbsolute':return Math.abs(v('input',v('value',v('a',0))));
   case 'Greater':return v('a')>v('b');
   case 'GetCharacterAttackToDps':return options.attackToDps??1;
   case 'GetDamageSourceType':return v('SourceType','None');
   case 'GreaterOrEqual':return v('a')>=v('b');
   case 'Equal':return v('a')===v('b');
   case 'And':return v('a')&&v('b');
   case 'Or':return v('a')||v('b');
   case 'Negate':return !v('input');
   case 'Vector3Lerp':{const a=vector(v('a')),b=vector(v('b'));return add(a,add(b,a,-1),Math.max(0,Math.min(1,v('t'))));}
   case 'Vector3Angle':return nativeVectorAngle(v('a'),v('b'));
   case 'GetSpineContainer':{const character=v('Target');return character?{get position(){return add(character.position,character===owner?spineOffset:[0,0,0]);},character}:null;}
   case 'BuffAddListen':return null;
   case 'Vector3Distance':return length(add(vector(v('a')),vector(v('b')),-1));
   case 'HasActiveBuff':return live?.hasBuff?.(v('Target',owner)?.combatId,v('BuffName'))??buffs.has(v('BuffName'));
   case 'GetCharacterIsNull':return !v('Value',v('Target')); 
   case 'GetIsCharacterEqual':return v('From',v('A'))===v('Target',v('B'));
   // Native party selection uses PartyManager.GetPartyFor(owner).StageMembers,
   // then HpRatio or HpRatioWithShield (ARM 0x3aba77c). The preview party is a singleton.
   case 'GetLowestHpStageMember':return [owner,...allies].sort((a,b)=>a.hpRatio-b.hpRatio)[0];
   case 'GetCharacterHpRatio':{
    const character=v('Target',owner);
    return live?.hpRatio?.(character?.combatId)??character?.hpRatio??options.hpRatio??1;
   }
   case 'IsInActiveBattle':return true;
   case 'GetCharacterMaxHpWithModifier':return options.maxHpById?.[v('Target',owner)?.combatId]??options.maxHp??1;
   case 'GetBuffStack':return live?.buffStack?.(v('Target',owner)?.combatId,v('BuffName'))??options.buffStacks?.[v('BuffName')]??0;
   case 'GetIsDead':return live?!live.position(v('Target',owner)?.combatId):false;
   case 'GetIsStageType':return n.TargetType==='Colosseum';
   case 'GetCurrentHitCount':return hitCount;
   case 'GetSpineSkinName':return 'default';
   case 'IsThereStaminaForAction':return stamina>0;
   case 'IsBreakAttack':return options.breakAttack??(stamina<=v('StaminaPerAction',options.action?.StaminaPerAction??0));
   case 'GetModifierForDiscreteStamina':{
    const capacity=options.characterStamina??100,cost=v('StaminaPerAction',20),duration=v('AttackDuration',.4);
    const breakModifier=v('StaminaBreakModifier',1.5),shots=Math.round(capacity/cost);
    const total=(shots-1)*duration+Math.max(duration,.5)+capacity/80;
    return total/(shots+breakModifier-1)*(v('IsBreak',false)?breakModifier:1)/Math.max(1,v('MaxHit',1))*(modifierScale?.()??1);
   }
   case 'GetPositionAt':return syncInfo.positions?.[v('Index',0)]||target.position;
   case 'GetIntegerAt':return syncInfo.integers?.[v('Index',0)]||0;
   case 'GetOptionTriggerInfo':return {target:v('Target'),position:v('Position'),integer:v('Integer',0)};
   case 'AppendPosition':case 'AppendInteger':case 'AppendTarget':case 'AppendDirection':{
    const info={...v('TargetInfo',{})},key={AppendPosition:'positions',AppendInteger:'integers',AppendTarget:'targets',AppendDirection:'directions'}[k];
    const first=values.has(n.$id+':0 Value')||n.defaultValues?.['0 Value']!=null?0:1;
    info[key]=[...(info[key]||[]),...Array.from({length:n.InputCount||n.inputCount||1},(_,i)=>v((first+i)+' Value'))];return info;}
   case 'ToSideDirection':return [vector(v('DirectionVector'))[0]<0?-1:1,0,0];
   case 'GetOwner':return owner;
   case 'GetClosestTargetInBattle':case 'GetTargetForManualProj':case 'GetTargetForManualMelee':case 'GetTargetForSupport':return port==='Direction'?direction:target;
   case 'GetActionTarget':return port==='Direction'?actionDirection:lockedTarget;
   case 'GetActionDirVector':return actionDirection;
   // The FX preview has no obstacle geometry. A host with a collision world
   // can supply the clipped endpoint; never substitute an enemy position.
   case 'GetClosestCollidedFieldObjects':{const origin=bound(owner,v('Pivot','Root')),delta=vector(v('Direction'));return options.clipMovement?.(origin,delta,v('EntityGroup'))??add(origin,delta);}
   case 'GetOwnerPosition':return bound(owner,v('Pivot','Root'));
   case 'GetBoundPosition':return bound(v('Target'),v('Pivot','Center'));
   case 'GetGroundPosition':{
    const position=vector(v('Position'));
    return options.groundPosition?.(position)??[position[0],0,position[2]];
   }
   case 'IsHittable':return target;
   case 'GetBoundDistance':return boundsDistance(v('Current',owner).position,v('Target',target).position);
   case 'GetOptionApply':return optionIds.has(v('TargetId'));
   case 'GetOptionAppliedSelector':return v(optionIds.has(v('TargetId'))?'True':'False');
   case 'GetExclusiveWeapon':return options.exclusiveWeapon!==false;
   case 'SelectUnit':return v(v('condition')?'ifTrue':'ifFalse');
   case 'LessOrEqual':return v('a')<=v('b');
   case 'Less':return v('a')<v('b');
   case 'ScalarMultiply':case 'GenericMultiply':return v('a')*v('b');
   case 'IsExistCacheEffect':return cache.has(v('EffectKey'));
   case 'MultiplyVectorFloat':return vector(v('A',v('Vector'))).map(x=>x*v('B',v('Float',1)));
   case 'AddVectorOffset':{
    const position=vector(v('Position')),heading=vector(v('Direction',direction));
    const offset=precision(v('OffsetAmount',0));
    return position.map((value,axis)=>precision(value+precision(heading[axis]*offset)));
   }
   case 'CalculateMovePosition':return add(bound(v('Target'),'Root'),vector(v('Direction',direction)),v('Magnitude',0));
   case 'GetEaseProgress':{const start=v('StartTime',0),stop=v('EndTime',1),t=routine?.time??time;return graphEase(v('EaseType','Linear'),(t-start)/(stop-start));}
   case 'GetRoutinePassedTime':return v('Routine')?.time||0;
   case 'GetAnyRoutineActive':return allInputs(n,'Routine').some(r=>r?.active);
   case 'IsOnwerDirectionInSector':{const sector={back:'First',right:'Third',front:'Fifth',left:'Seventh'}[options.direction||'right'];return String(v('Sector','')).split(',').includes(sector);}
   case 'OnUpdateFrame':return port==='DeltaTime'?dt:time;
   case 'CollisionInit':{const c={...Object.fromEntries(Object.keys(n.defaultValues||{}).map(key=>[key,v(key)])),type:n.CalculatorType,active:false,hits:new Set(),hitCounts:new Map(),lastHit:new Map(),elapsed:0};for(const key of ['Radius','Size','Duration','DamageTerm','MaxHit','Angle','InnerRadius','Height'])if(values.has(n.$id+':'+key))c[key]=v(key);outputs.set(n.$id,{Result:c});return c;}
   case 'InvokeMember':
    if(n.member?.targetType==='UnityEngine.Mathf'){const f=v('%f',0);switch(n.member.name){case 'Pow':return f**v('%p');case 'Sqrt':return Math.sqrt(f);case 'FloorToInt':return Math.floor(f);case 'Clamp':return Math.max(v('%min'),Math.min(v('%max'),v('%value')));}}
    if(n.member?.targetType==='CharacterTool.ToolFieldObject'&&['Equals','ReferenceEquals'].includes(n.member.name))return v('%objA')===v('%objB');
    if(n.member?.targetType==='UnityEngine.Vector3'&&n.member.name==='.ctor')return ['%x','%y','%z'].map(key=>v(key,0));
    if(n.member?.targetType==='UnityEngine.Random'&&n.member.name==='Range'){const a=v('%minInclusive',0),b=v('%maxInclusive',v('%maxExclusive',1)),draw=random.nextFloat();return n.member.parameterTypes?.[0]==='System.Int32'?a+Math.min(b-a-1,Math.floor(draw*(b-a))):a+draw*(b-a);}
    break;
   case 'GetHitEffect':case 'GetHitSound':return {node:n};
   case 'GetModifier':{
    const modifier=v('Modifier',1)+v('ModifierAdd',0)*Math.max(0,(options.skillLevel??1)-1);
    return modifier/Math.max(1,v('MaxHit',1))*(modifierScale?.()??1);
   }
   case 'GetAilmentInfo':return {kind:v('AilmentType',options.action?.Ailment||options.action?.Connect),gauge:v('IsFullGauge',false)?100:v('Gauge',0)+v('GaugeAdd',0)*Math.max(0,(options.skillLevel??1)-1)};
   case 'GetCharacterDps':return options.characterDps??1;
   case 'GetCharacterMaxHp':return options.characterMaxHp??1;
  }
  throw Error('Unsupported graph value '+k+'.'+port);
 }
 function emit(id,port){for(const next of controls.get(id+':'+port)||[])run(next);}
 function effect(n,screen=false){
  const key=input(n,'EffectKey'),info=vars[key],preset=selected(info,'PresetName');
  if(!preset)return null;const effect=effects.get(preset);if(!effect)throw Error('Graph effect missing: '+preset);
  const position=vector(input(n,'Position',bound(owner,'Root'))),dir=vector(input(n,'Direction',[0,0,0]));
  const scale=input(n,'Scale',1),parent=input(n,'ParentObject',null);
  const track={effect,at:0,link:{delay:eventTime,end:0,clips:[],screen,directed:length(dir)>0,
   graphDirection:dir,graphPosition:position,graphOwnerAtBirth:owner.position.slice(),graphFollow:parent===owner,
   scaleFactor:typeof scale==='number'?scale:1,fxEnd:eventTime+effect.duration}};
  if(inProjectileCallback&&options.liveProjectileEffects)live?.projectileEffects?.([track]);
  else if(!options.headless){tracks.push(track);events.push({time:eventTime,type:kind(n),node:n.$id,preset});}
  outputs.set(n.$id,{PooledObject:track});return track;
 }
 function run(n){
  if(++operations>200000)throw Error('Graph instruction budget exceeded');
  const k=kind(n),v=(key,f)=>input(n,key,f),out=port=>emit(n.$id,port);if(options.debug){recent.push([time,k,n.$id]);if(recent.length>20)recent.shift();}
  if(mirageState.control(k,v,vars,selected,eventTime)){out('OutputTrigger');return;}
  if(passive.has(k)){
   if(['ApplyHeal','ApplyDrainShield','RecoverMana','CureAllDebuff'].includes(k))events.push({type:k,time:eventTime,target:v('HealTarget',v('Target',owner))?.combatId,amount:v('Amount',0),ratio:v('Ratio',0)});
   if(k==='ApplyAggro')events.push({type:k,time:eventTime,target:v('AggroTarget')?.combatId,amount:v('Amount',0),duration:v('Duration',0)});
   if(k==='ChangeSupportCrashBehaviour')events.push({type:k,time:eventTime,behaviour:v('CrashBehaviour','None')});
   if(k==='SetIsControllingCharacter')events.push({type:k,time:eventTime,controlsMovement:v('IsControllingCharacter',true)});if(k==='ResetAggro')events.push({type:k,time:eventTime});out('OutputTrigger');return;
  }
  switch(k){
   case 'ApplyBuff':{
    const name=selected(vars[v('BuffKey')],'BuffName')||v('BuffKey'),recipient=v('Target',owner),sender=v('Sender',owner);
    if(!recipient)break;
    buffs.add(name);events.push({type:'ApplyBuff',time:eventTime,name,level:v('BuffLevel',0),target:recipient.combatId});emitFrame();
    const specs=Object.values(options.native?.buffs||{}),base=specs.find(b=>b.Name===name);
    const applied=base?.ClassName==='MultipleGroup'?base.BuffId.map(id=>specs.find(b=>b.Id===id)).filter(Boolean):base?[base]:[];
    for(const buff of applied){
     buffs.add(buff.Name);
     for(const listener of byType.get('BuffAddListen')||[]){
      const id=input(listener,'TargetBuffId',0),cls=input(listener,'TargetBuffClass',''),category=input(listener,'TargetCategory','');
      if(id>0&&buff.Id!==id||cls&&buff.ClassName!==cls)continue;
      if(category)throw Error('Unsupported native buff category filter: '+category);
      outputs.set(listener.$id,{Target:recipient,Sender:sender,Buff:buff});
      emit(listener.$id,'trigger');
     }
     const expiry=(byType.get('BuffExpireListen')||[]).filter(n=>!input(n,'TargetBuffId',0)||input(n,'TargetBuffId')===buff.Id);
     if(expiry.length&&buff.Duration>0)pending.push({time:eventTime+buff.Duration,run:()=>{buffs.delete(buff.Name);for(const listener of expiry){outputs.set(listener.$id,{Target:recipient,Sender:sender,Buff:buff});emit(listener.$id,'trigger');}}});
    }
    break;
   }
   case 'RemoveBuff':{const name=vars[v('BuffKey')]?.BuffName||v('BuffKey');buffs.delete(name);events.push({type:'RemoveBuff',time:eventTime,name});break;}
   case 'IncreaseHitCount':{const amount=v('Amount',1);hitCount+=amount;events.push({type:k,time:eventTime,amount});break;}
   case 'UseStaminaPerAction':{const cost=v('StaminaPerAction',options.action?.StaminaPerAction??0);stamina=Math.max(0,stamina-cost);events.push({type:k,time:eventTime,cost,remaining:stamina});break;}
   case 'For':{const step=v('step',1),last=v('lastIndex',0);if(!step)throw Error('Zero graph loop step');let count=0;for(let i=v('firstIndex',0);step>0?i<last:i>last;i+=step){if(++count>10000)throw Error('Graph loop budget exceeded');outputs.set(n.$id,{currentIndex:i});out('body');}out('exit');return;}
   case 'SwitchOnInteger':out(n.options.includes(v('selector'))?'%'+v('selector'):'default');return;
   case 'PlayJump':jump={at:eventTime,height:v('Height',0),up:v('JumpDuration',0),stay:v('AerialDuration',0),down:v('FallDuration',v('JumpDuration',0))};break;
   case 'EulerRotateEffect':{const t=v('PooledObject',cache.get(v('ManageKey')));if(t){const angle=vector(v('EulerAngle')),previous=t.link.eulerPath?.at(-1)?.position||[0,0,0];t.link.eulerMask=['X','Y','Z'].map((axis,i)=>t.link.eulerMask?.[i]||v('Override'+axis,false));t.link.eulerPath??=[];t.link.eulerPath.push({time:eventTime,position:angle.map((x,i)=>v('Override'+'XYZ'[i],false)?x:previous[i])});}break;}
   case 'UpdateEffect':{const t=cache.get(v('ManageKey'));if(t){t.link.motionPath??=[{time:t.link.delay,position:t.link.graphPosition.slice()}];t.link.motionPath.push({time:eventTime,position:vector(v('Position',t.link.graphPosition))});if(values.has(n.$id+':Direction'))t.link.graphDirection=vector(v('Direction'));}break;}
   case 'SetSpineFade':{const previous=alpha.at(-1);if(previous){const t=previous.duration?Math.min(1,(eventTime-previous.at)/previous.duration):1;alphaValue=previous.from+(previous.value-previous.from)*t;}alpha.push({at:eventTime,from:alphaValue,value:v('TargetAlpha',1),duration:v('Duration',0)});break;}
   case 'SetSpineSortingLayer':sorting.push({at:eventTime,layer:v('LayerName','Default'),order:v('SortingOrder',0)});break;
   case 'SetCollisionSize':{const c=v('Calculator');if(c)c.Size=vector(v('Size'));break;}
   case 'InvokeMember':{const result=value(n,'result');outputs.set(n.$id,{result});out('exit');return;}
   case 'SetSpineOffset':spineOffset=vector(v('Offset'));break;
   case 'SetSpineRotate':spineAngle=v('Angle',0);break;
   case 'GetSummonedEach':for(const summoned of options.summonedMembers||[]){outputs.set(n.$id,{EachFieldObject:summoned});out('Each');}break;
   case 'GetPartyMemberEach':case 'GetStageMemberEach':for(const member of [owner,...allies]){outputs.set(n.$id,{EachFieldObject:member});out('Each');}break;
   case 'CollisionInBattleOnce':for(const t of targets){outputs.set(n.$id,{EachFieldObject:t});out('Each');}break;
   case 'IsHittableTarget':{const target=v('Target');out(target&&!target.absent?'True':'False');out('Exit');return;}
   case 'SwitchOnProjectileHit':out('%'+v('Enum'));return;
   case 'PublishSyncAction':{const info=v('TriggerInfo',{}),actionName=v('ActionName',options.action?.Name);
    // A named recipient (e.g. role charge counters) must not re-enter this
    // projectile's OnSyncAction. The preview exposes the cross-action event.
    if(actionName&&actionName!==options.action?.Name){events.push({type:k,time:eventTime,actionName,info});break;}
    pending.push({time:eventTime,run:()=>{syncInfo=info;root('OnSyncAction');}});break;}
   case 'PublishTriggerOption':{
    const id=v('TargetOptionId'),row=optionRows.get(id),graph=options.native?.graphs?.[row?.GraphName];
    const info=v('TriggerInfo',{});
    if(optionIds.has(id)&&graph&&id!==options.action?.Id&&!live?.dispatchStageOption?.(id)&&eventTime>=(optionCooldowns.get(id)??-Infinity)){
     const sub=interpretActionGraph(graph,index,{...options,live:null,action:row,optionTrigger:info,initialPosition:owner.position});
     tracks.push(...sub.tracks.map(t=>({...t,at:eventTime+t.at})));events.push(...sub.graphTrace.events.map(e=>({...e,time:eventTime+e.time})));optionCooldowns.set(id,eventTime+(row.CoolTime||0));
    }
    events.push({type:k,time:eventTime,optionId:id,info});break;
   }
   case 'ShootProjectile':shoot(n);break;
   case 'SetLockedTarget':{
    // Re-lock along the current XZ bearing of the action's target.
    if(lockedTarget?.absent)lockedTarget=null;
    if(lockedTarget){
     const x=precision(lockedTarget.position[0]-owner.position[0]);
     const z=precision(lockedTarget.position[2]-owner.position[2]);
     const gap=precision(Math.sqrt(precision(precision(x*x)+precision(z*z))));
     if(gap>precision(1e-5))actionDirection=[precision(x/gap),0,precision(z/gap)];
    }
    break;
   }
   case 'SetVariable':vars[v('name')]=v('input');out('assigned');out('exit');return;
   case 'AddListItem':{const list=v('listInput');if(!Array.isArray(list))throw Error('Graph list is not an array');list.push(v('item'));outputs.set(n.$id,{listOutput:list});out('exit');return;}
   case 'ClearList':{const list=v('listInput');if(Array.isArray(list))list.length=0;out('exit');return;}
   case 'If':out(v('condition')?'ifTrue':'ifFalse');return;
   case 'NullCheck':out(v('input')==null?'ifNull':'ifNotNull');return;
   case 'StartRoutine':for(const r of allInputs(n,'Routine'))if(r){r.active=true;r.time=0;r.old=-1e-7;r.fired.clear();}break;
   case 'EndRoutine':for(const r of allInputs(n,'Routine'))if(r)r.active=false;break;
   case 'OnUpdateRoutine':{const previous=routine;for(let i=1;i<=(n.InputCount||1);i++){const r=v(i+' Routine');if(!r?.active)continue;routine=r;r.old=r.time;r.time=precision(r.time+dt);out(i+' Update');}routine=previous;out('OutputTrigger');return;}
   case 'IsTimePassed':case 'IsTimePassedForFinishAction':{
    const before=routine?.old??oldTime,now=routine?.time??time,timer=precision(v('Timer'));
    if(!Number.isFinite(timer))throw Error('Invalid graph timer '+n.$id);
    const fired=routine?.fired||globalFired,key=n.$id+':'+timer;
    const crossed=live?(before<timer&&timer<=now||timer===0&&before===0):timer<=now+1e-9;
    if(crossed&&!fired.has(key)){
     fired.add(key);
     const prior=eventTime;
     if(!live)eventTime=time-(now-timer);
     if(k==='IsTimePassedForFinishAction'){
      if(routine)routine.active=false;
      if(!finished){finished=true;end=eventTime;root('OnFinishAction');live?.finishAction?.();}
     }else out('True');
     eventTime=prior;
    }
    out('Exit');return;
   }
   case 'IsTimeBetween':{
    const min=precision(v('MinTimer')),max=precision(v('MaxTimer'));
    if((routine?.time??time)+(live?0:1e-9)>=min&&(routine?.old??oldTime)<max)out('True');
    out('Exit');return;
   }
   case 'PlayAnim':{const info=vars[v('AnimKey')];if(!info){events.push({type:'MissingNativeAnimation',key:v('AnimKey'),time:eventTime});break;}const track=v('AnimationTrack','Base');for(const c of clips)if(c.track===track&&c.end==null)c.end=eventTime;clips.push({name:(info.$type?.endsWith('ToolEmotionInfo')?'[emo]':'')+selected(info,'AnimationName'),start:eventTime,speed:info.Scale||1,loop:!!info.Loop,targetDuration:info.TargetDuration||undefined,track});break;}
   case 'RemoveAnim':for(const c of clips)if(c.track===v('AnimationTrack','Base')&&c.end==null)c.end=eventTime;break;
   case 'PlayEffect':effect(n);break;
   case 'PlayScreenEffect':effect(n,true);break;
   case 'CacheEffect':cache.set(v('ManageKey'),v('PooledObject'));break;
   case 'DisposeEffect':for(let i=1;i<=(n.InputCount||1);i++){const t=cache.get(v(i+' Managed Key'));if(t)t.link.fxEnd=Math.min(t.link.fxEnd,eventTime);}break;
   // ShortDash decelerates from DashSpeed to zero: distance = speed * duration / 2.
   case 'PlayDash':{
    const duration=v('DashDuration',0),start=owner.position.slice(),speed=v('DashSpeed',0);
    const focus=v('Target');
    const focusPosition=focus&&!focus.absent&&(!options.targetIds||focus.combatId!=null)?focus.position:null;
    const path=shortDashPath(start,focusPosition,vector(v('Direction',direction)),speed,duration,
     v('ManualMinDistance',0),options.manualControl?speed:speed*.6);
    const at=eventTime+v('StayDuration',0);
    if(duration>0){
     events.push({type:k,time:eventTime,delay:at,duration,...path,slide:v('DashOnBlockType','Slide')!=='Stop'});
     if(!live)dash={at,duration,start,end:add(start,path.direction,path.distance)};
    }
    break;
   }
   case 'ExecuteLerpMove':{
    const from=vector(v('StartPos')),to=vector(v('TargetPos')),progress=Math.max(0,Math.min(1,v('Progress',0)));
    moveOwner(add(from,add(to,from,-1),progress),v('MoveType',''));
    break;
   }
   case 'ExcuteInstantMove':moveOwner(vector(v('TargetPos')),v('MoveType',''));break;
   case 'CollisionCalculateStart':{const c=v('Calculator');if(c){c.active=true;c.elapsed=0;c.hits.clear();c.hitCounts.clear();c.lastHit.clear();}break;}
   case 'CollisionCalculateEnd':for(const c of allInputs(n,'Calculator'))if(c)c.active=false;break;
   case 'WhileCollisionCalculate':case 'CollisionCalculateOnce':{
    const c=v('Calculator'),once=k==='CollisionCalculateOnce';let total=0;
    if(c&&once){c.elapsed=0;c.hits.clear();c.hitCounts.clear();c.lastHit.clear();}
    // AreaBattleCollision tests the previous elapsed time, then processes the current step.
    const duration=c?.Duration??Infinity;
    const canStep=c?.active&&(live?c.elapsed<precision(duration):c.elapsed+dt<=duration+1e-9);
    if(canStep&&!once)c.elapsed=precision(c.elapsed+dt);
    if(c&&(once||canStep)){
     const p=vector(v('Position',bound(owner))),d=vector(v('Direction',direction)),size=vector(c.Size),r=options.targetRadius??.275;
     const candidates=live&&c.type==='Cylinder'
      ?sortCylinderHits(targets.filter(candidate=>!candidate.absent&&overlapsGraphArea(candidate.position,p,c,d,size)),p)
      :targets;
     for(const candidate of candidates){
      const last=c.lastHit.get(candidate.id);
      const coolingDown=last!=null&&precision(c.elapsed-last)<precision(c.DamageTerm??Infinity)-(live?0:1e-9);
      if(candidate.absent||(c.hitCounts.get(candidate.id)||0)>=(c.MaxHit||1)||coolingDown)continue;
      if(live){
       if(c.type!=='Cylinder'&&!overlapsGraphArea(candidate.position,p,c,d,size))continue;
      }else{
       const diff=add(bound(candidate),p,-1),along=diff[0]*d[0]+diff[2]*d[2],across=diff[0]*d[2]-diff[2]*d[0];
       const radial=Math.hypot(along,across);
       if(c.InnerRadius!=null&&radial+r<c.InnerRadius)continue;
       if(c.type==='Pie'&&radial&&along/radial<Math.cos((c.Angle??360)*Math.PI/360)-r/Math.max(.01,radial))continue;
       if(c.type==='RotatableCube'){
        const insideEnds=c.IsCenterToSide?along>=-r&&along<=size[0]+r:Math.abs(along)<=size[0]/2+r;
        if(!insideEnds||Math.abs(across)>size[2]/2+r)continue;
       }else if(Math.hypot(diff[0],diff[2])>(c.Radius??2)+r)continue;
      }
      c.hits.add(candidate.id);c.hitCounts.set(candidate.id,(c.hitCounts.get(candidate.id)||0)+1);
      c.lastHit.set(candidate.id,c.elapsed);total++;outputs.set(n.$id,{EachFieldObject:candidate,Total:total});out('Each');
     }
    }
    outputs.set(n.$id,{...outputs.get(n.$id),Total:total});
    if(total>0)out('True');
    out('OnExecute');out('OutputTrigger');return;
   }
   case 'ApplyDamage':{
    for(const key of ['HitEffect','EffectInfo']){const hit=v(key);if(hit?.node)effect(hit.node);}
    const recipient=v('DamageTarget',target);
    // ApplyOnlyTarget limits ailment fields while the damage command still hits this recipient.
    const applyAilment=!v('ApplyOnlyTarget',false)||recipient===target;
    events.push({type:k,time:eventTime,node:n.$id,target:recipient?.combatId,modifier:v('Modifier',1),
     damageType:v('DamageType',options.action?.BaseDamageType),damageSourceType:v('DamageSourceType',options.damageSourceType),
     continueAfterDeath:finished&&routine?.active===true,
     skipActionScale:!!modifierScale,ailment:applyAilment?v('AilmentInfo',null):null,
     ailmentRatio:v('AilmentRatio',1),forceAilment:applyAilment&&v('IsForceAilment',false),
     stun:v('StunDuration',0),stunFactor:stunFactors[v('StunFactor','None')],forceCritical:v('ForceCritical',false)});
    break;
   }
   case 'SetActionInactive':break;
   case 'PublishTriggerAction':{const info=v('TriggerInfo',{});pending.push({time:eventTime,run:()=>{syncInfo=info;root('OnDeclareAction');root('OnStartAction');}});break;}
   case 'GetClosestTargetFrom':{
    // Native 0x3ab8678 searches around FromTarget and excludes that exact object.
    const from=v('FromTarget'),origin=from?.position;if(!origin)throw Error('Closest-target source is null');
    const candidates=targets.filter(t=>t!==from&&length(add(t.position,origin,-1))<=v('SearchRange',3));
    candidates.sort((a,b)=>length(add(a.position,origin,-1))-length(add(b.position,origin,-1)));
    const found=candidates[0]||null,delta=found?add(found.position,owner.position,-1):direction,norm=length(delta);
    outputs.set(n.$id,{Target:found,Direction:norm?delta.map(x=>x/norm):[0,0,0]});break;
   }
   case 'GetClosestTargetInBattle':case 'GetTargetForManualProj':case 'GetTargetForManualMelee':case 'GetTargetForSupport':break;
   case 'AppendTarget':case 'AppendDirection':break;
   case 'ReturnBool':checkResult=v('Bool',false);return;
   case 'ReturnFloat':return;
   default:throw Error('Unsupported graph control '+k);
  }
  out('OutputTrigger');
 }
 function shoot(n){
  const info=vars[input(n,'Key')],spec=options.native?.projectiles?.[selected(info,'SpecName')];
  if(!spec)throw Error('Missing graph projectile: '+selected(info,'SpecName'));
  const at=eventTime,d=vector(input(n,'Direction',direction)),start=add(vector(input(n,'Position',bound(owner))),d,info.Offset||0);
  // The high-angle class draws an arc, but collision advances along the launch direction.
  // Its lifetime is capped by the distance to TargetPos sampled at launch.
  const arcTarget=highAngleProjectilePresets.has(spec.PresetName)?vector(input(n,'TargetPos')):null;
  const arcDistance=arcTarget?length(add(arcTarget,start,-1)):0;
  const life=arcTarget?Math.min(spec.Lifetime,arcDistance/spec.Speed):spec.Lifetime;
  const label=input(n,'Label',0),following=input(n,'TargetToFollow'),handlers=byType.get('ProjectileHit')||[];
  function report(type,body,position,heading){
   const previous=checkResult,previousCallback=inProjectileCallback;
   checkResult=undefined;
   inProjectileCallback=true;
   for(const node of handlers){
    outputs.set(node.$id,{OnHitType:type,OnHitTarget:body,OnHitPosition:position,HitPosition:position,HitDirection:heading,Label:label,OnHitLabel:label});
    emit(node.$id,'Trigger');
   }
   const stop=checkResult??!!body;
   checkResult=previous;
   inProjectileCallback=previousCallback;
   return stop;
  }
  const seen=new Set(),walls=live?.walls??options.projectileWalls;
  const accel=spec.Accel??0,angularSpeed=spec.HomingAngularSpeed??0;
  let state={position:start,direction:d,speed:spec.Speed};
  const playLive=live?.projectileEffects;
  const draw=playLive||!options.headless&&!options.liveProjectileEffects;
  const arcBase=start[1]+(spec.ExtraSingleParameters?.[1]??0);
  function flightPosition(position,when){
   if(!arcTarget)return position;
   const mid=.75+(spec.ExtraSingleParameters?.[0]??0),rise=arcTarget[1]-arcBase;
   const progress=life>1e-5?(when-at)*spec.Speed/arcDistance:0;
   return [position[0],arcBase+progress*(4*mid-rise+2*progress*(rise-2*mid)),position[2]];
  }
  const path=draw?[{time:at,position:flightPosition(start,at)}]:null,flightTracks=[];
  const directionPath=path&&angularSpeed>0?[{time:at,position:d}]:null;
  const flight=playLive?{until:at+life}:null;
  function addPreset(preset,when,link={},output=tracks){
   if(!path||!preset)return;
   const effect=effects.get(preset);
   if(!effect)throw Error('Missing graph projectile FX: '+preset);
   const effectLink={delay:when,end:0,clips:[],anchor:'center',graphDirection:d,graphPosition:start,fxEnd:when+effect.duration,...link};
   output.push({effect,at:0,link:effectLink});
  }
  function playPreset(preset,when,link){
   if(!preset||!path)return;
   const output=playLive?[]:tracks;
   addPreset(preset,when,link,output);
   playLive?.(output);
  }
  playPreset(spec.ShootEffectPreset,at);
  if(path)for(const preset of [spec.PresetName,...(spec.ExtraPoolInfo||[]).map(p=>p.PresetName)]){
   addPreset(preset,at,{motionPath:path,directionPath,fxEnd:at+life},flightTracks);
  }
  if(flightTracks.length){
   if(playLive)playLive(flightTracks,flight);
   else tracks.push(...flightTracks);
  }
  function sampleFlight(when,position,heading){
   if(!path)return;
   const sample={time:when,position:flightPosition(position,when)};
   if(path.at(-1).time===when)path[path.length-1]=sample;
   else path.push(sample);
   if(directionPath){
    const sample={time:when,position:heading};
    if(directionPath.at(-1).time===when)directionPath[directionPath.length-1]=sample;
    else directionPath.push(sample);
   }
  }
  function finish(when,position,heading,reason){
   if(!path)return;
   sampleFlight(when,position,heading);
   if(flight)flight.until=when;
   else for(const track of flightTracks)track.link.fxEnd=when;
   const link={graphPosition:position,graphDirection:heading};
   if(reason==='SelfDestruction')playPreset(spec.ExpirePreset,when,link);
   if(reason!=='ForceEliminate'&&spec.Exploding)playPreset(spec.ExplosionPreset,when,link);
  }
  function sweep(from,to,heading,previous,elapsed){
   const hit=sweepProjectile(from,to,targets,walls,spec,heading,seen,(body,point,fraction)=>{
    const savedTime=eventTime;
    eventTime=at+previous+fraction*(elapsed-previous);
    if(body)playPreset(spec.HitPreset,eventTime,{graphPosition:point,graphDirection:heading});
    // The map walls are field objects. Ground is the separate height-map event.
    const stop=report('FieldObject',body,point,heading);
    eventTime=savedTime;
    return stop;
   });
   if(hit)finish(at+previous+hit.time*(elapsed-previous),hit.point,heading,'FieldObject');
   return hit;
  }
  const step=(previous,elapsed)=>{
   if(live?.ownerDead?.()){
    report('ForceEliminate',null,state.position,state.direction);
    finish(at+elapsed,state.position,state.direction,'ForceEliminate');
    return;
   }
   const next=stepHomingProjectile(state,elapsed-previous,{accel,angularSpeed,
    target:following&&!following.absent?bound(following):null});
   if(sweep(state.position,next.position,next.direction,previous,elapsed))return;
   state=next;
   if(elapsed>=life){
    report('SelfDestruction',null,next.position,next.direction);
    finish(at+elapsed,next.position,next.direction,'SelfDestruction');
    return;
   }
   sampleFlight(at+elapsed,next.position,next.direction);
   const nextAt=Math.min(life,elapsed+1/60);
   pending.push({time:at+nextAt,run:()=>step(elapsed,nextAt)});
  };
  if(input(n,'CalculateInner',false)&&sweep(bound(owner),start,d,0,0))return;
  const tick=Math.min(life,1/60);
  pending.push({time:at+tick,run:()=>step(0,tick)});
 }
 function flush(){let count=0;while(pending.some(e=>e.time<=time+1e-9)){
  if(++count>10000)throw Error('Graph event queue did not settle');const event=pending.find(e=>e.time<=time+1e-9);pending.splice(pending.indexOf(event),1);
  const previous=eventTime;eventTime=event.time;event.run();eventTime=previous;
 }}
 function root(type,port='trigger'){for(const n of byType.get(type)||[])emit(n.$id,port);}
 if(live?.cancelled?.())return;
 syncPositions();root('OnInit');root('BattleEnterEventListen');
 if(options.checkHittable){root('IsHittable','Trigger');return checkResult??false;}
 if(options.optionTrigger){for(const n of byType.get('OnTriggerOption')||[])outputs.set(n.$id,{Target:options.optionTrigger.target,Position:options.optionTrigger.position,Integer:options.optionTrigger.integer??0});root('OnTriggerOption');finished=true;}
 else if(options.action?.Name.startsWith('GraphStamina:'))root('TriggerAction','Trigger');
 else{root('OnDeclareAction');root('OnStartAction');}
 flush();
 // Process zero-time events before the first integration step.
 dt=0;root('OnUpdateFrame');dt=1/60;emitFrame();
 for(let frame=1;!options.optionTrigger;frame++){
  if(live)dt=Math.fround(yield);
  oldTime=time;time=live?Math.fround(time+dt):frame/60;eventTime=time;
  if(!finished&&live?.cancelled?.()){
   // Ordinary cancellation closes the cast. Already-launched projectiles and secondary routines keep their lifetime.
   const castRoutine=vars.Routine_0??routines[0];
   if(castRoutine)castRoutine.active=false;
   finished=true;end=time;root('OnFinishAction');
  }
  if(dash){const t=Math.max(0,Math.min(1,(time-dash.at)/dash.duration));owner.position=add(dash.start,add(dash.end,dash.start,-1),t*(2-t));if(t===1)dash=null;}
  syncPositions();
  if(!live?.cancelled?.()||routines.some(r=>r.active))root('OnUpdateFrame');
  flush();emitFrame();
  if(!options.headless){
   const offset=spineOffset.slice();
   if(jump){const elapsed=time-jump.at;let h=0;if(elapsed<=jump.up){const t=jump.up?elapsed/jump.up:1;h=jump.height*(1-(1-t)**2);}else if(elapsed<=jump.up+jump.stay)h=jump.height;else {const t=jump.down?(elapsed-jump.up-jump.stay)/jump.down:1;h=jump.height*(1-Math.min(1,t)**2);if(t>=1)jump=null;}offset[1]+=h;}
   spineSamples.push({time,position:offset,angle:spineAngle});
  }
  if(!options.headless||!live)samples.push({time,position:owner.position.slice()});
  if(finished&&!routines.some(r=>r.active)&&!pending.length)break;
  if(time+1e-9>=60)throw Error('Action graph did not terminate'+(options.debug?JSON.stringify({recent,vars:Object.fromEntries(Object.entries(vars).filter(([k,v])=>typeof v!=='object')),routines,pending:pending.length,finished,end}):''));
 }
 for(const track of tracks){track.link.end=end;track.link.graphPath=samples;}
 return {actor:{end,clips,graphPath:samples,spinePath:spineSamples,alpha,sorting,mirages:mirageState.mirages},tracks,duration:Math.max(end,...tracks.map(t=>t.at+t.link.fxEnd)),graphTrace:{source:graph.source,events,operations,stamina:{before:staminaBefore,after:stamina}}};
}
