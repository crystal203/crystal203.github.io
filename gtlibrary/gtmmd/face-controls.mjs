import {expressionFrame,neutralExpression} from './animate-expression.mjs';
import {mix} from './motion.mjs';

function fresh(){
  return {value:{...neutralExpression},target:{...neutralExpression},fromVowel:'',vowelStart:0,blinkStart:-Infinity};
}
const clamp=t=>Math.min(1,Math.max(0,t));
const quantize=(t,n)=>Math.round(t*n)/n;
export function bindFaceControls(element,selectAngle,invalidate){
  const controls=element('faceControls'),direction=element('faceDirection');
  const fields={blink:'eyeLid',mouth:'mouthAmount',x:'gazeX',y:'gazeY'};
  const valueFields=Object.values(fields).map(element);
  let models=new Map(),states={front:fresh(),side:fresh()},timer=0,next=0,following=false;
  let values={},support={};
  const selected=()=>direction.value==='both'?['front','side']:[direction.value];
  const now=()=>performance.now();
  function refresh(){
    const names=selected(),first=states[names[0]].target;
    for(const [k,id] of Object.entries(fields))element(id).value=k==='mouth'&&!first.vowel?100:100*first[k];
    element('vowel').value=first.vowel;
    controls.disabled=models.size===0||following;
    const has=k=>names.some(n=>support[n]?.[k]);
    element('vowel').disabled=element('mouthAmount').disabled=!has('mouth');
    element('gazeX').disabled=element('gazeY').disabled=!has('gaze');
    element('eyeLid').disabled=element('blinkNow').disabled=element('autoBlink').disabled=!has('blink');
  }
  direction.onchange=()=>{
    refresh();
    if(direction.value!=='both')selectAngle(direction.value);
  };
  valueFields.forEach(input=>input.oninput=()=>{
    for(const name of selected())for(const [key,id] of Object.entries(fields)){
      if(id===input.id)states[name].target[key]=Number(input.value)/100;
    }
    invalidate();
  });
  element('vowel').onchange=()=>{
    for(const n of selected()){
      const s=states[n],v=element('vowel').value;
      s.fromVowel=s.value.vowel;s.vowelStart=now();
      if(v)s.value.vowel=v;
      s.target.vowel=v;s.target.mouth=v?Number(element('mouthAmount').value)/100:0;
    }
    invalidate();
  };
  function trigger(at){
    for(const n of selected())states[n].blinkStart=at;
    invalidate();
  }
  element('blinkNow').onclick=()=>trigger(now());
  element('autoBlink').onchange=()=>{next=now()+350;invalidate();};
  element('resetFace').onclick=()=>{
    states={front:fresh(),side:fresh()};values={};element('autoBlink').checked=false;refresh();invalidate();
  };
  function setModel(value){
    models=value;support={};
    for(const [n,side] of [['front',false],['side',true]]){
      const m=[...models.values()].find(m=>m.side===side&&!m.mirrored);
      if(!m)continue;
      support[n]={blink:m.art.eyes.some(Boolean),mouth:Boolean(m.mouths),gaze:m.eyes.some(e=>e.iris)};
    }
    element('resetFace').onclick();
  }
  function update(at){
    const dt=Math.min(50,at-timer);timer=at;
    if(following||!models.size)return false;
    if(element('autoBlink').checked&&at>=next){
      trigger(at);
      next=at+2600+Math.random()*1900;
    }
    let changed=false;
    for(const [n,s] of Object.entries(states)){
      const frame={vowel:s.value.vowel};
      for(const key of Object.keys(fields)){
        const to=s.target[key],from=s.value[key];
        s.value[key]=Math.abs(to-from)<.009?to:mix(from,to,1-Math.exp(-dt/35));
        frame[key]=quantize(s.value[key],key==='blink'?20:24);
      }
      const elapsed=at-s.blinkStart;
      if(elapsed>=0&&elapsed<210){
        const blink=elapsed<75?elapsed/75:1-(elapsed-75)/135;
        frame.blink=Math.max(frame.blink,quantize(clamp(blink),20));
      }
      if(!s.target.vowel&&!frame.mouth)s.value.vowel=frame.vowel='';
      const t=clamp((at-s.vowelStart)/130);
      if(s.fromVowel&&t<1){
        frame.fromVowel=s.fromVowel;
        frame.vowelMix=quantize(t*t*(3-2*t),16);
      }
      const previous=values[n];
      if(!previous||Object.keys(frame).some(k=>previous[k]!==frame[k])||Object.keys(previous).some(k=>!(k in frame)))changed=true;
      values[n]=frame;
    }
    return changed;
  }
  function setFollowing(on){
    following=on;controls.disabled=models.size===0||on;
  }
  function snapshot(){
    return {direction:direction.value,auto:element('autoBlink').checked,
      targets:Object.fromEntries(Object.entries(states).map(([name,state])=>[name,{...state.target}]))};
  }
  function restore(saved){
    direction.value=saved.direction;
    element('autoBlink').checked=saved.auto;
    next=now()+350;
    for(const [name,target] of Object.entries(saved.targets)){
      states[name]=fresh();
      states[name].target={...target};
      states[name].value={...target};
    }
    refresh();invalidate();
  }
  function capture(){
    const bound=models,auto=element('autoBlink').checked,directions=selected();
    const targets=Object.fromEntries(Object.entries(states).map(([name,state])=>[name,{...state.target}]));
    return (motion,time)=>{
      if(motion)return expressionFrame(bound,neutralExpression,{front:motion,side:motion});
      const elapsed=(time+3.15)%3.5;
      if(!auto||elapsed>=.21)return expressionFrame(bound,neutralExpression,targets);
      const blink=elapsed<.075?elapsed/.075:(.21-elapsed)/.135;
      const frame={...targets};
      for(const name of directions)frame[name]={...targets[name],blink:Math.max(blink,targets[name].blink)};
      return expressionFrame(bound,neutralExpression,frame);
    };
  }
  return {setModel,setFollowing,update,snapshot,restore,capture,textures:motion=>expressionFrame(models,neutralExpression,
    motion?{front:motion,side:motion}:values)};

}
