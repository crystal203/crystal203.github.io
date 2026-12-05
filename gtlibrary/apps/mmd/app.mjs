import {characterCatalog,chooseSkin,loadPack,projectPack,cameraScale,heroStages} from '../../gtmmd/character-assets.mjs?v=face-gain';
import {characterThumbnails} from '../../gtmmd/character-thumbnails.mjs';
import {parseBVH,rest} from '../../gtmmd/motion.mjs';
import {parseVMD} from '../../gtmmd/vmd.mjs';
import {prepareExpressionRig} from '../../gtmmd/animate-expression.mjs';
import {bindFaceControls} from '../../gtmmd/face-controls.mjs';
import {preparePart} from '../../gtmmd/raster.mjs';
import {defaultSideAngle,solve} from '../../gtmmd/rig.mjs';
import {width,height,orbitSpeed,wrapAngle,samplePose,sampleFace,renderActor,drawSource} from '../../gtmmd/preview.mjs?v=face-gain';
import {exportMotion} from '../../gtmmd/export.mjs';
import {offerDownload} from '../../core/export-utils.js';

const $=id=>document.getElementById(id);
const params=new URLSearchParams(location.search);
const actor=$('actor'),source=$('source'),context=actor.getContext('2d');
const pixels=context.createImageData(width,height);
const motions=new Map([
  ['walk',{id:'walk',duration:1.2}],
  ['rest',{id:'rest',duration:1}],
  ['reach',{asset:'reach.bvh'}],
  ['wavefile',{asset:'wavefile.vmd'}]
]);
const lifetime=new AbortController();
const thumbnails=characterThumbnails($('characters'),lifetime.signal);
let entries,sorted=[],wiki,selected,pack,rigs,activeSkin='',zoom=1,stages=[];
let characterLoad,selectionId=0,motionId='walk',motionRequest=0,importId=0;
let time=0,angle=32,playing=true,dirty=true,last=performance.now(),frameId,exportAbort;
const face=bindFaceControls($,inspectFacing,invalidate);

function invalidate(){dirty=true;}
function notice(id,text='',error=false){
  const element=$(id);
  GTI18n.setText(element,text);
  element.classList.toggle('error',error);
  element.hidden=!text;
}
function setPlay(value){
  playing=value;
  GTI18n.setText($('play'),value?'暂停':'播放');
  invalidate();
}
function motion(){
  return {...motions.get(motionId),follow:!$('vmdControls').hidden&&$('followVmdFace').checked,
    mouthGain:Number($('vmdMouthGain').value)/100,gazeGain:Number($('vmdGazeGain').value)/100};
}
function seek(value){time=value;invalidate();}
function setAngle(value,manual=true){
  angle=wrapAngle(value);
  if(manual)$('orbit').checked=false;
  invalidate();
}
function inspectFacing(yaw){
  if(!rigs)return;
  const current=solve(rigs,angle,samplePose(motion(),time)).yaw;
  setPlay(false);
  setAngle(angle+yaw-current);
}
function draw(){
  const current=motion(),pose=samplePose(current,time);
  drawSource(source,pose);
  if(rigs){
    renderActor(pixels,rigs,pose,angle,zoom,face.textures(sampleFace(current,time)));
    context.putImageData(pixels,0,0);
  }else context.clearRect(0,0,width,height);
  $('angle').value=angle;
  $('yaw').value=rigs?angle.toFixed(1)+'°':'';
  $('time').value=Math.round(time/current.duration*Number($('time').max));
  $('timeOut').value=time.toFixed(2)+' / '+current.duration.toFixed(2)+' s';
}
function tick(now){
  const delta=Math.min(.1,(now-last)/1000);
  last=now;
  if(!exportAbort){
    if(playing)seek((time+delta)%motion().duration);
    if(rigs&&$('orbit').checked)setAngle(angle+orbitSpeed*delta,false);
    if(face.update(now))invalidate();
    if(dirty){
      dirty=false;
      try{draw();}
      catch(error){
        rigs=null;face.setModel(new Map());setReady();
        context.clearRect(0,0,width,height);
        notice('status',error.message,true);
      }
    }
  }
  frameId=requestAnimationFrame(tick);
}

function setReady(){
  $('angle').disabled=$('orbit').disabled=!rigs;
  $('viewControls').disabled=false;
  $('exportControls').disabled=!rigs;
  invalidate();
}
function renderCharacters(){
  if(!entries)return;
  thumbnails.reset();
  const query=$('search').value.trim().toLowerCase();
  const priority=entry=>{
    if(!query)return 1;
    const terms=[entry.name,...GTI18n.namesFor(entry.name,entry.label),...entry.aliases,...GTAliases.get('spine/character',entry.name)];
    const labels=terms.map(term=>term.toLowerCase());
    const prefix=entry.name.toLowerCase()+'_';
    if(labels.includes(query)||(query.startsWith(prefix)&&/^\d+$/.test(query.slice(prefix.length))))return 3;
    if(labels.some(label=>label.startsWith(query)))return 2;
    return labels.some(label=>label.includes(query))?1:0;
  };
  const rows=sorted.map(entry=>({entry,score:priority(entry)})).filter(row=>row.score).sort((a,b)=>b.score-a.score).map(row=>row.entry);
  const ordered=GTFavorites.order(rows,entry=>['spine/character',entry.name]);
  const fragment=document.createDocumentFragment();
  if(!ordered.length){
    const empty=document.createElement('p');empty.className='notice';empty.textContent='未找到角色';fragment.append(empty);
  }
  const visible=ordered.slice(0,100);
  if(!query&&selected&&!visible.includes(selected))visible.unshift(selected);
  for(const entry of visible){
    const choice=document.createElement('button');choice.type='button';choice.dataset.name=entry.name;
    choice.setAttribute('aria-pressed',String(entry===selected));
    const label=document.createElement('span');label.textContent=entry.label;
    choice.append(thumbnails.create(entry),label);
    choice.title=entry.name;
    choice.onclick=()=>{
      const skin=query.startsWith(entry.name.toLowerCase()+'_')?query:undefined;
      selectCharacter(entry,skin);
    };
    fragment.append(GTFavorites.row(choice,'spine/character',entry.name,entry.label));
  }
  if(ordered.length>100){
    const more=document.createElement('p');more.className='notice';more.textContent='输入名称筛选更多角色';fragment.append(more);
  }
  $('characters').replaceChildren(fragment);
}

async function updateStages(entry,skin,version,signal){
  const hero=wiki&&GTWikiCatalog.resolve(wiki,{name:entry.name,skin});
  if(!hero)return;
  const table=await heroStages(hero,signal);
  if(version!==selectionId)return;
  stages=table.filter(stage=>stage.asset?.key?.startsWith('character:')&&entries.has(stage.asset.key.slice(10)));
  if(!stages.some(stage=>stage.asset.key==='character:'+entry.name))return;
  const matching=stages.filter(stage=>stage.asset.key==='character:'+entry.name&&stage.asset.skin===skin);
  $('heroStage').replaceChildren(new Option('选择形态',''),...stages.map(stage=>new Option(stage.label,stage.name)));
  $('heroStage').value=matching[0]?.name||'';
  $('stageField').hidden=false;
}
async function selectCharacter(entry,wanted){
  const version=++selectionId;
  characterLoad?.abort();
  characterLoad=new AbortController();
  const {signal}=characterLoad;
  selected=entry;rigs=null;activeSkin='';
  $('skin').disabled=true;
  $('skin').replaceChildren();
  $('stageField').hidden=true;
  const name=$('actorName');
  GTI18n.setText(name,entry.label);
  GTI18n.bindText(name.firstChild,entry.name);
  for(const button of $('characters').querySelectorAll('[data-name]'))button.setAttribute('aria-pressed',String(button.dataset.name===entry.name));
  face.setModel(new Map());setReady();notice('status','正在加载角色…');
  try{
    const next=pack?.entry===entry?pack:await loadPack(entry,signal);
    if(version!==selectionId||signal.aborted)return;
    pack=next;
    activeSkin=chooseSkin(entry.name,next.skins,wanted);
    $('skin').replaceChildren(...next.skins.map(skin=>new Option(skin,skin)));
    $('skin').value=activeSkin;
    $('skin').disabled=false;
    const query=new URL(location.href);
    query.searchParams.set('name',entry.name);
    query.searchParams.set('skin',activeSkin);
    query.searchParams.delete('character');
    history.replaceState(null,'',query);
    GTBridge.selection({folder:'character',name:entry.name,skin:activeSkin});
    try{
      const nextRigs=projectPack(next,activeSkin);
      const scale=cameraScale(nextRigs);
      renderActor(new ImageData(92,74),nextRigs,rest,90,scale);
      face.setModel(prepareExpressionRig(nextRigs,next,preparePart));
      rigs=nextRigs;zoom=scale;
      notice('status');
    }catch(error){
      console.debug('gtMMD',entry.name,activeSkin,error);
      notice('status','此皮肤无法投影舞蹈动作',true);
    }
    setReady();
    updateStages(entry,activeSkin,version,signal).catch(error=>{if(!signal.aborted)console.debug(error);});
  }catch(error){
    if(version!==selectionId||signal.aborted)return;
    notice('status',error.message,true);
  }
}

function decodeMotion(data,filename){
  const clip=/\.vmd$/i.test(filename)?parseVMD(data):parseBVH(data);
  const pose=clip.sample(0);
  if(!Number.isFinite(clip.duration)||clip.duration<=0||Object.values(pose).some(point=>!point.every(Number.isFinite)))throw Error('无可播放的动作帧');
  return {clip,duration:clip.duration};
}
async function loadMotion(id){
  const item=motions.get(id);
  if(!item.asset)return item;
  item.pending??=fetch(new URL('../../gtmmd/motions/'+item.asset,import.meta.url),{signal:lifetime.signal})
    .then(response=>{
      if(!response.ok)throw Error('动作读取失败 · HTTP '+response.status);
      return item.asset.endsWith('.vmd')?response.arrayBuffer():response.text();
    })
    .then(data=>{
      const loaded=decodeMotion(data,item.asset);
      motions.set(id,loaded);
      return loaded;
    })
    .catch(error=>{delete item.pending;throw error;});
  return item.pending;
}
function refreshFaceMotion(){
  const channels=motions.get(motionId).clip?.channels;
  $('vmdControls').hidden=!(channels?.eyes||channels?.blink||channels?.mouth.length);
  $('vmdMouthField').hidden=!channels?.mouth.length;
  $('vmdGazeField').hidden=!channels?.movingEyes;
  const {follow}=motion();
  $('vmdMouthGain').disabled=$('vmdGazeGain').disabled=!follow;
  face.setFollowing(follow);
  invalidate();
}
async function selectMotion(id){
  const request=++motionRequest;
  $('motion').value=motionId;
  notice('motionStatus');
  try{
    const next=await loadMotion(id);
    if(request!==motionRequest||lifetime.signal.aborted)return;
    motionId=id;$('motion').value=id;
    $('start').value=0;$('end').value=String(next.duration);
    refreshFaceMotion();seek(0);setPlay(true);
  }catch(error){
    if(request===motionRequest&&!lifetime.signal.aborted)notice('motionStatus',error.message,true);
  }
}
async function importMotions(files){
  const request=++motionRequest;
  const failures=[];
  let latest;
  for(const file of files){
    try{
      if(!/\.(bvh|vmd)$/i.test(file.name))throw Error('请选择 BVH 或 VMD');
      const data=/\.vmd$/i.test(file.name)?await file.arrayBuffer():await file.text();
      if(lifetime.signal.aborted)return;
      const item=decodeMotion(data,file.name),id='import-'+(++importId);
      let label=file.name,suffix=1;
      while([...$('motion').options].some(option=>option.text===label))label=file.name+' ('+(++suffix)+')';
      motions.set(id,item);$('motion').add(new Option(label,id));latest=id;
    }catch(error){failures.push(file.name+' · '+error.message);}
  }
  if(request!==motionRequest)return;
  if(latest)await selectMotion(latest);
  if(failures.length)notice('motionStatus',failures.join(' / '),true);
}

function updateFormat(){
  const alpha=$('format').value==='gif'||$('format').value==='png';
  $('transparent').disabled=!alpha;
  $('background').disabled=alpha&&$('transparent').checked;
}
function lockExport(locked){
  for(const panel of document.querySelectorAll('.picker,.viewer,#motionControls,#faceControls,#exportControls'))panel.inert=locked;
  $('exportProgress').hidden=!locked;
  $('progress').value=0;
}
async function exportClip(){
  if(!rigs||exportAbort)return;
  const current=motion(),start=Number($('start').value),end=Number($('end').value),fps=Number($('fps').value);
  const duration=end-start,frames=Math.ceil(duration*fps);
  if(!Number.isInteger(fps)||fps<1||fps>100||start<0||end>current.duration||duration<=0||frames>3600){
    notice('exportStatus','检查起止时间和帧率 · 上限 3600 帧',true);return;
  }
  const format=$('format').value,size=Number($('size').value);
  const transparent=!$('transparent').disabled&&$('transparent').checked;
  const background=$('background').value,spin=$('orbit').checked;
  const image=new ImageData(width*size,height*size);
  const frozen={angle,zoom,rigs,textures:face.capture()};
  const name=activeSkin||selected.name;
  exportAbort=new AbortController();
  const {signal}=exportAbort;
  lockExport(true);notice('exportStatus');
  try{
    const result=await exportMotion({format,width:image.width,height:image.height,frames,fps,duration,transparent,background,signal,
      getFrame:(_,elapsed)=>{
        const at=start+elapsed,yaw=frozen.angle+(spin?elapsed*orbitSpeed:0);
        renderActor(image,frozen.rigs,samplePose(current,at),wrapAngle(yaw),frozen.zoom,frozen.textures(sampleFace(current,at),elapsed));
        return image.data;
      },
      onProgress:value=>{$('progress').value=value;}
    });
    if(!signal.aborted){
      offerDownload($('download'),result.blob,name+'_dance.'+result.extension);
      notice('exportStatus','导出完成');
    }
  }catch(error){if(!signal.aborted)notice('exportStatus',error.message,true);}
  finally{exportAbort=null;lockExport(false);invalidate();}
}

$('search').oninput=renderCharacters;
$('search').onkeydown=event=>{if(event.key==='Enter')$('characters').querySelector('[data-name]')?.click();};
$('skin').onchange=()=>selectCharacter(selected,$('skin').value);
$('heroStage').onchange=()=>{
  const stage=stages.find(item=>item.name===$('heroStage').value);
  if(stage)selectCharacter(entries.get(stage.asset.key.slice(10)),stage.asset.skin);
};
$('angle').oninput=()=>setAngle(Number($('angle').value));
$('time').oninput=()=>{setPlay(false);seek(Number($('time').value)/Number($('time').max)*motion().duration);};
$('play').onclick=()=>setPlay(!playing);
$('motion').onchange=()=>selectMotion($('motion').value);
$('importButton').onclick=()=>$('import').click();
$('import').onchange=()=>{
  const files=[...$('import').files];$('import').value='';
  if(files.length)void importMotions(files);
};
$('followVmdFace').onchange=refreshFaceMotion;
for(const channel of ['Mouth','Gaze']){
  const slider=$('vmd'+channel+'Gain');
  slider.oninput=()=>{$('vmd'+channel+'Value').value=slider.value+'%';invalidate();};
}
$('format').onchange=$('transparent').onchange=updateFormat;
$('export').onclick=exportClip;
$('cancel').onclick=()=>{exportAbort?.abort();notice('exportStatus','已取消导出');};
let drag;
$('stage').onpointerdown=event=>{
  if(!rigs||event.button!==0)return;
  drag={x:event.clientX,angle};
  $('stage').setPointerCapture(event.pointerId);
};
$('stage').onpointermove=event=>{if(drag)setAngle(drag.angle+(event.clientX-drag.x)*.7);};
$('stage').onlostpointercapture=()=>{drag=null;};
$('stage').onkeydown=event=>{
  if(!rigs||!['ArrowLeft','ArrowRight'].includes(event.key))return;
  event.preventDefault();setAngle(angle+(event.key==='ArrowLeft'?5:-5));
};
addEventListener('gt-language-change',renderCharacters);
addEventListener('gt-aliases-change',renderCharacters);
addEventListener('gt-favorites-change',renderCharacters);
addEventListener('gt-dispose',()=>{
  lifetime.abort();characterLoad?.abort();exportAbort?.abort();cancelAnimationFrame(frameId);
},{once:true});

async function init(){
  updateFormat();
  frameId=requestAnimationFrame(tick);
  [entries,wiki]=await Promise.all([characterCatalog(lifetime.signal),GTWikiCatalog.load().catch(()=>null)]);
  if(lifetime.signal.aborted)return;
  sorted=[...entries.values()].sort((a,b)=>a.name.localeCompare(b.name,'en'));
  const entry=entries.get(params.get('name')||params.get('character'))||entries.get('hana')||sorted[0];
  if(!entry)throw Error('没有可用角色');
  const yaw={front:0,side:defaultSideAngle,back:180}[params.get('direction')];
  if(yaw!==undefined)setAngle(yaw);
  selected=entry;renderCharacters();$('search').disabled=false;
  await selectCharacter(entry,params.get('skin'));
}
init().catch(error=>{if(!lifetime.signal.aborted)notice('status',error.message,true);});
