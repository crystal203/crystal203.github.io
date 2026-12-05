import {
 captureTeamPreset,decodeTeamPreset,encodeTeamPreset,readTeamPresets,teamPresetLabel,
 teamPresetName,teamPresetNameLimit,writeTeamPresets,
} from './team-presets.js';

export function bindTeamPresets(dialog,open,{heroes,catalog,getFormation,apply}){
 const field=name=>dialog.querySelector(`[data-${name}]`);
 const team=field('preset-team'),list=field('preset-list'),name=field('preset-name');
 const file=field('preset-file'),status=field('preset-status'),preview=field('preset-preview');
 const save=field('preset-save'),rename=field('preset-rename'),replace=field('preset-replace');
 const remove=field('preset-delete'),download=field('preset-export'),load=field('preset-apply');
 const close=field('preset-close');
 const roster=new Map(heroes.map(hero=>[hero.key,hero]));
 let presets=[],busy=false;
 name.maxLength=teamPresetNameLimit;

 const chosen=()=>presets.find(preset=>preset.id===list.value);
 const side=()=>Number(team.value);
 function notice(message,error=false){
  status.textContent=message;
  status.classList.toggle('error',error);
 }
 function refresh(){
  const preset=chosen(),target=teamPresetLabel(side());
  save.textContent=`保存当前${target}为新预设`;
  load.textContent=`载入到${target}`;
  for(const button of [rename,replace,remove,download,load])button.disabled=busy||!preset;
  for(const control of [save,close,team,list,name,file])control.disabled=busy;
  preview.replaceChildren();
  if(!preset)return;
  for(const [index,{key,cell,equipment}] of preset.members.entries()){
   const hero=roster.get(key);
   const row=document.createElement('li'),heading=document.createElement('strong');
   heading.textContent=`${hero.name}${index===0?' · 队长':''}`;
   const location=document.createElement('span');
   location.textContent=`站位 ${cell+1}`;
   const gear=document.createElement('span');
   gear.className='preset-equipped';
   const slots=[catalog.accessory[equipment.accessory],...equipment.cards.map(id=>catalog.cards[id]),
    catalog.merch[equipment.merch],catalog.relic[equipment.relic],catalog.shield?.[equipment.shield]];
   gear.textContent=slots.filter(Boolean).map(item=>item.name).join(' · ')||'空装备';
   row.append(heading,location,gear);
   preview.append(row);
  }
 }
 function updatePresetOptions(id=list.value){
  const options=presets.map(({id,name,team})=>{
   const option=new Option(`${name} · ${GTI18n.translate(teamPresetLabel(team))}`,id);
   option.setAttribute('data-i18n-ignore','');
   return option;
  });
  list.replaceChildren(new Option(presets.length?'选择预设':'暂无预设',''),...options);
  list.value=id;
 }
 function select(id=''){
  updatePresetOptions(id);
  name.value=chosen()?.name??'';
  refresh();
 }
 addEventListener('gt-language-change',()=>{if(dialog.open)updatePresetOptions();});
 function persist(next,id,message){
  writeTeamPresets(next,localStorage);
  presets=next;
  select(id);
  notice(message);
 }
 function perform(operation){
  try{operation();}
  catch(error){notice(error.message,true);}
 }
 function saveCurrent(id){
  const formation=getFormation();
  if(!formation)return;
  const draft=captureTeamPreset(name.value,side(),formation.placements,heroes,catalog);
  const updated={...draft,id:id??crypto.randomUUID()};
  const next=id?presets.map(preset=>preset.id===id?updated:preset):[...presets,updated];
  persist(next,updated.id,id?'已用当前队伍更新预设。':'已保存队伍预设。');
 }
 open.addEventListener('click',()=>{
  const formation=getFormation();
  if(!formation)return;
  presets=readTeamPresets(heroes,catalog,localStorage);
  team.value=String(formation.team);
  select(list.value);
  notice('');
  dialog.showModal();
 });
 close.onclick=()=>dialog.close();
 dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
 list.onchange=()=>{name.value=chosen()?.name??'';notice('');refresh();};
 team.onchange=refresh;
 save.onclick=()=>perform(()=>saveCurrent());
 rename.onclick=()=>perform(()=>{
  const preset=chosen(),nextName=teamPresetName(name.value);
  persist(presets.map(row=>row===preset?{...row,name:nextName}:row),preset.id,'已重命名预设。');
 });
 replace.onclick=()=>perform(()=>saveCurrent(chosen().id));
 remove.onclick=()=>perform(()=>{
  const preset=chosen();
  persist(presets.filter(row=>row!==preset),'',`已删除「${preset.name}」。`);
 });
 download.onclick=()=>{
  const preset=chosen();
  const blob=new Blob([encodeTeamPreset(preset)],{type:'application/json'});
  const url=URL.createObjectURL(blob),link=document.createElement('a');
  link.href=url;
  link.download=`GTColo-${preset.name.replace(/[<>:"/\\|?*]/g,'_')}.json`;
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
 };
 file.onchange=async()=>{
  const imported=file.files[0];
  file.value='';
  if(!imported)return;
  busy=true;refresh();
  try{
   const preset=decodeTeamPreset(await imported.text(),heroes,catalog);
   const added={...preset,id:crypto.randomUUID()};
   persist([...presets,added],added.id,`已导入「${added.name}」。`);
  }catch(error){notice(error instanceof SyntaxError?'文件不是有效的 JSON。':error.message,true);}
  finally{busy=false;refresh();}
 };
 load.onclick=async()=>{
  const preset=chosen(),target=side();
  busy=true;refresh();notice('正在载入队伍…');
  try{await apply(preset,target);dialog.close();}
  catch(error){notice(`载入失败 · ${error.message}`,true);}
  finally{busy=false;refresh();}
 };
}
