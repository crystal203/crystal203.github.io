import {runBatch} from './batch-runner.js';
import {defaultFrameTiming,maxTrials,normalizeTolerances,toleranceFields} from './batch-simulation.js';

const historyKey='gtcolo.batch.history.v1';
const number=new Intl.NumberFormat('zh-CN',{maximumFractionDigits:2});
const percent=new Intl.NumberFormat('zh-CN',{style:'percent',maximumFractionDigits:2});

const statusLabels={running:'正在模拟',complete:'模拟完成',cancelled:'已停止',error:'模拟中断'};
const rate=(wins,total)=>total?percent.format(wins/total):'—';

function bindToleranceRange(row,key,label,clearError){
 const range=row.querySelector('.batch-range');
 const track=range.querySelector('.batch-range-track');
 const handles=[...range.querySelectorAll('input')],fields=[...row.querySelectorAll('input[type=number]')];
 const minimum=key==='allyTaunt'||key==='taunt'?0:1;
 row.querySelector('.batch-tolerance-label').textContent=label;
 for(const [index,field] of fields.entries()){
  const lower=index===0,endpoint=lower?'下限':'上限';
  field.name=key+(lower?'Min':'Max');
  field.min=handles[index].min=String(minimum);
  field.setAttribute('aria-label',`${label}${endpoint}百分比`);
  handles[index].setAttribute('aria-label',`${label}${endpoint}滑杆`);
 }
 function render(){
  const span=Number(handles[0].max)-minimum;
  const position=value=>`${100*(value-minimum)/span}%`;
  track.style.setProperty('--lower',position(handles[0].valueAsNumber));
  track.style.setProperty('--upper',position(handles[1].valueAsNumber));
  track.style.setProperty('--baseline',position(100));
  for(const handle of handles)handle.setAttribute('aria-valuetext',`${handle.value}%`);
 }
 function readFields(){
  const [lower,upper]=fields.map(field=>field.valueAsNumber);
  if(!fields.every(field=>field.validity.valid)||lower>upper)return;
  const max=String(Math.max(200,upper));
  for(const [index,handle] of handles.entries()){
   handle.max=max;
   handle.value=fields[index].value;
  }
  render();
 }
 function setEndpoint(index,value){
  const other=handles[1-index].valueAsNumber;
  handles[index].value=String(index===0?Math.min(value,other):Math.max(value,other));
  for(const [i,field] of fields.entries())field.value=handles[i].value;
  clearError();
  render();
 }
 readFields();
 for(const [index,handle] of handles.entries()){
  handle.oninput=()=>setEndpoint(index,handle.valueAsNumber);
  fields[index].oninput=readFields;
 }
 // Use the same track for both handles. Direction picks a handle when they overlap.
 let drag;
 function valueAt(x){
  const rect=track.getBoundingClientRect();
  return minimum+(x-rect.left)/rect.width*(Number(handles[0].max)-minimum);
 }
 range.onpointerdown=event=>{
  if(drag||!event.isPrimary||event.button!==0||handles[0].matches(':disabled'))return;
  event.preventDefault();
  const values=handles.map(handle=>handle.valueAsNumber);
  const value=valueAt(event.clientX);
  const nearest=Math.abs(value-values[0])<Math.abs(value-values[1])?0:1;
  const onThumb=Math.abs(value-values[nearest])<=valueAt(event.clientX+8)-value;
  const index=values[0]===values[1]?(onThumb?null:(value<values[0]?0:1)):nearest;
  drag={id:event.pointerId,x:event.clientX,index,offset:onThumb?value-values[nearest]:0};
  range.setPointerCapture(event.pointerId);
  if(index!==null){
   handles[index].focus({preventScroll:true});
   if(!onThumb)setEndpoint(index,Math.round(value));
  }
 };
 range.onpointermove=event=>{
  if(drag?.id!==event.pointerId||event.clientX===drag.x&&drag.index===null)return;
  if(drag.index===null){
   drag.index=event.clientX<drag.x?0:1;
   handles[drag.index].focus({preventScroll:true});
  }
  setEndpoint(drag.index,Math.round(valueAt(event.clientX)-drag.offset));
 };
 range.onlostpointercapture=()=>{drag=null;};
 return fields;
}

export function bindBatchDialog(dialog,opener,getInput){
 const find=selector=>dialog.querySelector(selector);
 const form=find('form'),count=find('[name=count]'),launch=find('[type=submit]'),stop=find('[data-stop]'),download=find('[data-download]');
 const section=find('[data-results]'),status=find('[data-status]'),bar=find('progress'),historyBody=find('tbody');
 const enableTolerances=find('[name=useTolerances]'),toleranceInputs=find('#batch-tolerances'),toleranceSummary=find('[data-tolerance-summary]');
 const toleranceError=find('[data-tolerance-error]');
 const frameSettings=find('#batch-frame-timing'),speed=form.elements.speed;
 const timingFields=['fps','speed','jitterMs','jitterChancePct'];
 const frameSummary=find('[data-frame-summary]'),frameValue=frameSummary.querySelector('output');
 for(const key of timingFields)form.elements[key].value=defaultFrameTiming[key];
 const hpChart=find('[data-hp-chart]'),hpBins=find('[data-hp-bins]'),hpMax=find('[data-hp-max]'),hpMid=find('[data-hp-mid]');
 const hpGroups=[];
 const fields=new Map([...dialog.querySelectorAll('[data-field]')].map(node=>[node.dataset.field,node]));
 let active,latest,history=[];
 try{
  const saved=JSON.parse(localStorage.getItem(historyKey));
  if(Array.isArray(saved))history=saved;
 }catch{}
 count.max=String(maxTrials);
 const clearToleranceError=()=>{toleranceError.hidden=true;};
 const toleranceFieldsByKey=Object.fromEntries(Object.entries(toleranceFields).map(([key,label])=>{
  const row=find('#batch-tolerance-row').content.cloneNode(true);
  const fields=bindToleranceRange(row,key,label,clearToleranceError);
  find('.batch-tolerance-fields').append(row);
  return [key,fields];
 }));
 function updateToleranceInputs(running){
  enableTolerances.disabled=running;
  toleranceInputs.hidden=!enableTolerances.checked;
  toleranceInputs.disabled=running||!enableTolerances.checked;
 }
 enableTolerances.onchange=()=>{clearToleranceError();updateToleranceInputs(!!active);};
 toleranceInputs.oninput=clearToleranceError;
 updateToleranceInputs(false);
 function renderHpHistogram({binWidthPercent,counts}){
  const maximum=Math.max(...counts[0],...counts[1]);
  hpChart.hidden=maximum===0;
  if(!maximum)return;
  const axisTop=Math.max(2,2*Math.ceil(maximum/2));
  hpMax.textContent=number.format(axisTop);
  hpMid.textContent=number.format(axisTop/2);
  for(const [index,blue] of counts[0].entries()){
   const from=index*binWidthPercent,to=from+binWidthPercent;
   if(!hpGroups[index]){
    const item=document.createElement('li');
    item.innerHTML='<div class="batch-hp-bars" aria-hidden="true"><i></i><i></i></div><span class="batch-hp-range" aria-hidden="true"></span><span class="batch-hp-counts"></span>';
    item.querySelector('.batch-hp-range').textContent=`${from}–${to}`;
    hpBins.append(item);
    hpGroups.push({item,columns:item.querySelectorAll('i'),description:item.querySelector('.batch-hp-counts')});
   }
   const {item,columns,description}=hpGroups[index],red=counts[1][index];
   for(const [team,total] of [blue,red].entries())columns[team].style.height=`${100*total/axisTop}%`;
   const upper=to===100?'100%':'低于 '+to+'%';
   description.textContent=item.title=`${from}% 至 ${upper}，我方胜 ${number.format(blue)} 局，敌方胜 ${number.format(red)} 局`;
  }
 }
 function render(result){
  section.hidden=false;
  const label=result.error?`模拟中断 · ${result.error}`:statusLabels[result.status];
  GTI18n.setText(status,label);
  bar.max=result.requested;bar.value=result.completed;
  frameSummary.hidden=!result.frameTiming;
  if(result.frameTiming){
   const {fps,speed=defaultFrameTiming.speed,jitterMs,jitterChancePct}=result.frameTiming;
   const baseline=`${fps} FPS · ${speed}×`;
   frameValue.value=jitterMs&&jitterChancePct?`${baseline} · ±${number.format(jitterMs)} ms · ${number.format(jitterChancePct)}%`:baseline;
  }
  toleranceSummary.hidden=!result.tolerances;
  if(result.tolerances){
   const summary=Object.entries(result.tolerances).map(([key,[min,max]])=>
    `${toleranceFields[key]} ${min===max?percent.format(min):`${percent.format(min)}–${percent.format(max)}`}`).join(' · ');
   GTI18n.setText(toleranceSummary,summary);
  }
  const values={count:`${number.format(result.completed)} / ${number.format(result.requested)}`,
   blue:`${rate(result.wins[0],result.completed)} · ${number.format(result.wins[0])} 胜`,
   red:`${rate(result.wins[1],result.completed)} · ${number.format(result.wins[1])} 胜`,
   draws:number.format(result.draws),time:`${number.format(result.wallSeconds)} 秒`,
   speed:`${number.format(result.matchesPerSecond)} 局/秒`,workers:number.format(result.workers)};
  for(const [key,value] of Object.entries(values))fields.get(key).textContent=value;
  renderHpHistogram(result.winnerHpHistogram);
 }
 function renderHistory(){
  const date=new Intl.DateTimeFormat(GTI18n.locale,{dateStyle:'short',timeStyle:'short'});
  historyBody.replaceChildren();
  for(const run of history){
   const row=historyBody.insertRow();
   for(const value of [date.format(new Date(run.startedAt)),statusLabels[run.status],`${number.format(run.completed)} / ${number.format(run.requested)}`,
    rate(run.wins[0],run.completed),`${number.format(run.wallSeconds)} 秒`,`${number.format(run.matchesPerSecond)} 局/秒`])row.insertCell().textContent=value;
  }
  find('details').hidden=!history.length;
 }
 renderHistory();
 addEventListener('gt-language-change',renderHistory);
 opener.onclick=()=>dialog.showModal();
 find('[data-close]').onclick=()=>dialog.close();
 stop.onclick=()=>active?.cancel();
 download.onclick=()=>{
  if(!latest)return;
  const url=URL.createObjectURL(new Blob([JSON.stringify(latest,null,2)],{type:'application/json'}));
  const link=document.createElement('a');link.href=url;link.download=`gtcolo-batch-${latest.seed}.json`;link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
 };
 form.onsubmit=async event=>{
  event.preventDefault();
  if(launch.disabled||!form.reportValidity())return;
  let tolerances;
  try{
   if(enableTolerances.checked)tolerances=normalizeTolerances(Object.fromEntries(Object.entries(toleranceFieldsByKey).map(
    ([key,fields])=>[key,fields.map(field=>field.valueAsNumber/100)])));
  }catch(error){
   toleranceError.hidden=false;
   toleranceError.textContent=error.message;
   return;
  }
  toleranceError.hidden=true;
  launch.disabled=count.disabled=speed.disabled=frameSettings.disabled=true;download.disabled=true;
  section.hidden=false;status.textContent='读取原生对局动作…';
  updateToleranceInputs(true);
  try{
   const input=await getInput();
   if(!input){status.textContent='阵容准备中，请稍后重试。';return;}
   const frameTiming=Object.fromEntries(timingFields.map(key=>[key,Number(form.elements[key].value)]));
   active=runBatch({...input,count:count.valueAsNumber,tolerances,frameTiming,onUpdate:render});
   stop.disabled=false;
   latest=await active.done;
   render(latest);
   const {snapshot,...entry}=latest;
   history=[entry,...history].slice(0,10);
   try{localStorage.setItem(historyKey,JSON.stringify(history));}catch{}
   renderHistory();
   download.disabled=false;
  }catch(error){
   section.hidden=false;status.textContent=`模拟中断 · ${error.message}`;
  }finally{
   active=null;launch.disabled=count.disabled=speed.disabled=frameSettings.disabled=false;stop.disabled=true;
   updateToleranceInputs(false);
  }
 };
}
