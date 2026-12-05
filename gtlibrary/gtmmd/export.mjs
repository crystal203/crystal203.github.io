import {exportAnimation} from '../core/animation-export.js';
import {checkCancelled} from '../core/export-utils.js';

export async function exportMotion(plan){
  const {format,width,height,frames,fps,duration,background,transparent,signal,getFrame,onProgress}=plan;
  if(format!=='gif')return exportAnimation(plan);
  checkCancelled(signal);
  const worker=new Worker(new URL('../gtfx/gif-worker.js',import.meta.url),{type:'module'});
  function request(data,transfer=[]){
    checkCancelled(signal);
    return new Promise((resolve,reject)=>{
      function finish(callback,value){
        signal.removeEventListener('abort',cancel);
        worker.onmessage=worker.onerror=null;
        callback(value);
      }
      const cancel=()=>finish(reject,signal.reason);
      signal.addEventListener('abort',cancel,{once:true});
      worker.onmessage=({data})=>data.type==='error'?finish(reject,Error(data.message)):finish(resolve,data);
      worker.onerror=event=>finish(reject,Error(event.message||'GIF 编码失败'));
      worker.postMessage(data,transfer);
    });
  }
  const [red,green,blue]=background.slice(1).match(/../g).map(hex=>parseInt(hex,16));
  try{
    await request({type:'start',width,height,transparent,threshold:128});
    for(let index=0;index<frames;index++){
      const rgba=new Uint8ClampedArray(getFrame(index,index/fps));
      if(!transparent)for(let i=0;i<rgba.length;i+=4){
        const alpha=rgba[i+3]/255;
        rgba[i]=red+(rgba[i]-red)*alpha;
        rgba[i+1]=green+(rgba[i+1]-green)*alpha;
        rgba[i+2]=blue+(rgba[i+2]-blue)*alpha;
        rgba[i+3]=255;
      }
      const start=index/fps,end=Math.min(duration,(index+1)/fps);
      const delay=Math.max(10,Math.round(end*100)*10-Math.round(start*100)*10);
      await request({type:'frame',index,rgba:rgba.buffer,delay},[rgba.buffer]);
      onProgress((index+1)/frames);
    }
    const result=await request({type:'finish'});
    return {blob:new Blob([result.bytes],{type:'image/gif'}),extension:'gif'};
  }finally{worker.terminate();}
}
