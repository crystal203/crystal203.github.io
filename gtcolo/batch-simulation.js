import {Colosseum,colosseumFrameDelta,mixBattleSeed} from './combat.js';
import {scriptActionModules} from '/gtlibrary/gtfx/script-actions.js';
import {UnityRand} from '/gtlibrary/gtfx/native-random.js';

export const maxTrials=0x100000000;
export const trialSeed=(batchSeed,index)=>mixBattleSeed((batchSeed+index)>>>0);
export const toleranceFields=Object.freeze({
 allyTaunt:'我方嘲讽强度',taunt:'敌方嘲讽强度',training:'敌方练度',performance:'敌方性能',
});
const toleranceKeys=Object.keys(toleranceFields);
const toleranceSalts={allyTaunt:0x03707344,taunt:0x243f6a88,training:0x85a308d3,performance:0x13198a2e};

export function normalizeTolerances(settings){
 if(settings==null)return null;
 if(typeof settings!=='object'||Array.isArray(settings))throw new TypeError('公差配置无效。');
 const ranges={};
 for(const [key,label] of Object.entries(toleranceFields)){
  const range=settings[key]??[1,1];
  const isTaunt=key==='allyTaunt'||key==='taunt';
  if(!Array.isArray(range)||range.length!==2||
   !Number.isFinite(range[0])||!Number.isFinite(range[1])||range[0]>range[1]||
   (isTaunt?range[0]<0:range[0]<=0)){
   throw new RangeError(`${label}范围无效。${isTaunt?'下限须大于等于零':'下限须大于零'}，且上限不得小于下限。`);
  }
  ranges[key]=range.slice();
 }
 const [minTraining,maxTraining]=ranges.training,[minPerformance,maxPerformance]=ranges.performance;
 if(!Number.isFinite(maxTraining*maxPerformance)||!Number.isFinite(1/minPerformance)||
  !Number.isFinite(maxTraining/minPerformance)||minTraining*minPerformance<=0||
  minTraining/maxPerformance<=0)throw new RangeError('练度与性能组合超出可计算范围。');
 return ranges;
}

export function sampleTolerances(ranges,seed){
 const sampled={};
 for(const key of toleranceKeys){
  const [min,max]=ranges[key];
  // A separate seed stream keeps tolerance sampling independent of combat RNG.
  const fraction=(mixBattleSeed(seed^toleranceSalts[key])+.5)/0x100000000;
  sampled[key]=min+(max-min)*fraction;
 }
 return sampled;
}

// MuMu set the display target to 60 FPS. The recordings sample at 30 FPS,
// which cannot measure the engine's frame jitter distribution.
export const defaultFrameTiming=Object.freeze({fps:60,speed:1,jitterMs:1,jitterChancePct:0});
const frameTimingSalt=0xbe35a7bd;

export function normalizeFrameTiming(settings=defaultFrameTiming){
 const {fps,speed=defaultFrameTiming.speed,jitterMs,jitterChancePct=defaultFrameTiming.jitterChancePct}=settings;
 if((speed!==1&&speed!==2)||!Number.isInteger(fps)||fps<20||fps>240||!Number.isFinite(jitterMs)||jitterMs<0||jitterMs>4||
    !Number.isFinite(jitterChancePct)||jitterChancePct<0||jitterChancePct>100)
  throw new RangeError('战斗速度须为 1 倍或 2 倍，帧率须为 20–240 FPS 的整数，抖动上限须为 0–4 ms，触发概率须为 0–100%。');
 return {fps,speed,jitterMs,jitterChancePct};
}

function frameClock(seed,{fps,speed,jitterMs,jitterChancePct}){
 const interval=1/fps;
 if(!jitterMs||!jitterChancePct){
  const fixed=colosseumFrameDelta(interval,speed);
  return ()=>fixed;
 }
 const rng=new UnityRand(mixBattleSeed(seed^frameTimingSalt));
 const jitter=jitterMs/1000,chance=jitterChancePct/100;
 let previousOffset=0;
 return ()=>{
  // Perturb each frame timestamp around its nominal position so the clock does not drift.
  const roll=rng.nextFloat();
  const offset=roll<=chance?(roll/chance-.5)*jitter:0;
  const elapsed=interval+offset-previousOffset;
  previousOffset=offset;
  return colosseumFrameDelta(elapsed,speed);
 };
}

const hpBinCount=10;
export const newResult=()=>({completed:0,wins:[0,0],draws:0,simulatedSeconds:0,steps:0,
 winnerHpHistogram:{binWidthPercent:100/hpBinCount,counts:[Array(hpBinCount).fill(0),Array(hpBinCount).fill(0)]}});

export function addResult(result,delta){
 result.completed+=delta.completed;
 result.wins[0]+=delta.wins[0];
 result.wins[1]+=delta.wins[1];
 result.draws+=delta.draws;
 result.simulatedSeconds+=delta.simulatedSeconds;
 result.steps+=delta.steps;
 for(const [team,counts] of result.winnerHpHistogram.counts.entries()){
  const incoming=delta.winnerHpHistogram.counts[team];
  for(let index=0;index<hpBinCount;index++)counts[index]+=incoming[index];
 }
}

export function packCombatResources(resources,placements){
 const sharedBuffs=new Map();
 return [...new Set(placements.map(p=>p.key))].map(key=>{
  const {native,index}=resources.get(key);
  const effects=index.effects.map(({preset,assetName,unavailable,duration,dispose,poolTimeLimit})=>
   ({preset,assetName,unavailable,duration,dispose,poolTimeLimit}));
  const hash=native.buffSource?.sha256;
  if(hash&&!sharedBuffs.has(hash))sharedBuffs.set(hash,native.buffs);
  return [key,{native:{...native,buffs:sharedBuffs.get(hash)??native.buffs},index:{effects}}];
 });
}

function headlessResource(hero,{native,index}){
 const plans=new Map(native.plans.filter(plan=>!plan.variantId).map(plan=>[plan.action,plan]));
 function combatModule(action,options){
  const plan=plans.get(action.Name);
  if(action.Name.startsWith('BasicSupport:')&&plan?.moves?.length){
   // This chain uses a target-relative path that is also consumed by collision.
   const [module]=scriptActionModules(index,{...options,appearance:hero.appearance??hero.spec.Name,heroAppearance:hero.spec.Name,
    weapon:hero.profile.weaponByAppearance[hero.spec.Name],profile:{...native.profile,defaultSkin:hero.spec.Name}},
    native,[plan],hero.battleStyle);
   return {actor:module.actor};
  }
  return {actor:{end:action.ActionDuration??action.EndTiming??action.Duration??plan?.end}};
 }
 return {native,index,combatModule};
}

export function createBatchBattle({roster,options,equipmentCatalog,resources,snapshot,tolerances,frameTiming}){
 const combatResources=new Map(resources.map(([key,resource])=>[key,headlessResource(roster.heroes.find(h=>h.key===key),resource)]));
 const {placements,accountBonuses,bounds}=snapshot;
 const game=new Colosseum(roster,combatResources,options,{equipmentCatalog,accountBonuses,headless:true});
 game.bounds=bounds;
 const formation=game.prepareFormation(placements);
 const ranges=normalizeTolerances(tolerances),timing=normalizeFrameTiming(frameTiming);
 return {game,run(seed,result){
  game.reset(placements,seed,formation);
  if(ranges)game.applyBattleTolerances(sampleTolerances(ranges,game.seed));
  game.start();
  const nextFrame=frameClock(game.seed,timing);
  let steps=0;
  while(game.state==='running'){game.tick(nextFrame());steps++;}
  if(result){
   result.completed++;
   if(game.winner===0||game.winner===1){
    result.wins[game.winner]++;
    const bin=Math.min(hpBinCount-1,Math.max(0,Math.floor(game.winnerHpRatio*hpBinCount)));
    result.winnerHpHistogram.counts[game.winner][bin]++;
   }else result.draws++;
   result.simulatedSeconds+=game.time;
   result.steps+=steps;
  }
  return game.winner;
 }};
}
