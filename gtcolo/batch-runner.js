import {addResult,maxTrials,newResult,normalizeFrameTiming,normalizeTolerances,packCombatResources} from './batch-simulation.js';

export function recommendedWorkers(count,logicalCores=navigator.hardwareConcurrency||2){
 return Math.min(8,Math.max(1,logicalCores-1),Math.ceil(count/6));
}

export function runBatch({count,snapshot,roster,options,equipmentCatalog,resources,tolerances,frameTiming,
 workers=recommendedWorkers(count),seed=crypto.getRandomValues(new Uint32Array(1))[0],onUpdate}){
 if(!Number.isInteger(count)||count<1||count>maxTrials)throw new RangeError('请输入有效的模拟次数。');
 if(!Number.isInteger(workers)||workers<1)throw new RangeError('并行 Worker 数量无效。');
 workers=Math.min(count,workers);
 const started=performance.now(),startedAt=new Date().toISOString(),result=newResult(),pool=[];
 const frozenSnapshot=structuredClone(snapshot);
 const ranges=normalizeTolerances(tolerances),timing=normalizeFrameTiming(frameTiming);
 const init={type:'init',roster,options,equipmentCatalog,resources:packCombatResources(resources,frozenSnapshot.placements),snapshot:frozenSnapshot,tolerances:ranges,frameTiming:timing};
 const chunkSize=Math.max(1,Math.min(24,Math.ceil(count/(workers*8))));
 let assigned=0,readyWorkers=0,setupSeconds=null,settled=false,resolve;
 const done=new Promise(finish=>{resolve=finish;});
 function report(status,error){
  const wallSeconds=(performance.now()-started)/1000;
  const {binWidthPercent,counts}=result.winnerHpHistogram;
  return {version:1,status,startedAt,seed,requested:count,workers,...result,wins:result.wins.slice(),
   frameTiming:{...timing},
   ...(ranges&&{tolerances:structuredClone(ranges)}),
   winnerHpHistogram:{binWidthPercent,counts:counts.map(row=>row.slice())},
   winRates:result.wins.map(wins=>result.completed?wins/result.completed:null),
   wallSeconds,setupSeconds,matchesPerSecond:result.completed/Math.max(wallSeconds,.000001),
   stepsPerSecond:result.steps/Math.max(wallSeconds,.000001),
   meanMatchSeconds:result.completed?result.simulatedSeconds/result.completed:null,error};
 }
 function finish(status,error){
  if(settled)return;
  settled=true;
  for(const worker of pool)worker.terminate();
  resolve({...report(status,error),snapshot:frozenSnapshot});
 }
 function assign(worker){
  if(assigned>=count)return;
  const remaining=count-assigned;
  const size=Math.min(chunkSize,Math.max(1,Math.ceil(remaining/workers)));
  worker.postMessage({type:'run',seed,start:assigned,count:size});
  assigned+=size;
 }
 try{
  for(let i=0;i<workers;i++){
   const worker=new Worker(new URL('./batch-worker.js',import.meta.url),{type:'module',name:`gtcolo-batch-${i+1}`});
   pool.push(worker);
   worker.onmessage=({data})=>{
    if(settled)return;
    if(data.type==='error'){finish('error',data.message);return;}
    if(data.type==='ready'){
     if(++readyWorkers===workers)setupSeconds=(performance.now()-started)/1000;
     assign(worker);return;
    }
    addResult(result,data.delta);
    if(result.completed===count){finish('complete');return;}
    if(data.type==='done')assign(worker);
    onUpdate?.(report('running'));
   };
   worker.onerror=event=>{event.preventDefault();finish('error',event.message||'后台 Worker 加载失败。');};
   worker.onmessageerror=()=>finish('error','无法读取后台模拟结果。');
   worker.postMessage(init);
  }
 }catch(error){finish('error',error.message);}
 onUpdate?.(report('running'));
 return {done,cancel:()=>finish('cancelled')};
}
