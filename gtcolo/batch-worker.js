import {createBatchBattle,newResult,trialSeed} from './batch-simulation.js';

let battle;

self.onmessage=({data})=>{
 try{
  if(data.type==='init'){
   battle=createBatchBattle(data);
   self.postMessage({type:'ready'});
   return;
  }
  const {seed,start,count}=data;
  let delta=newResult(),lastReport=performance.now();
  for(let index=start;index<start+count;index++){
   battle.run(trialSeed(seed,index),delta);
   const now=performance.now();
   if(now-lastReport>=220&&index+1<start+count){
    self.postMessage({type:'progress',delta});
    delta=newResult();lastReport=now;
   }
  }
  self.postMessage({type:'done',delta});
 }catch(error){
  self.postMessage({type:'error',message:error.message});
 }
};
