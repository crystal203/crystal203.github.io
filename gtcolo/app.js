import {Colosseum,ailmentNames} from './combat.js';
import {NativeView,loadActionResources,loadResources} from './native-view.js';
import {resultDelay} from './battle-presentation.js';
import {formationCellAt,initialFormation,loadFormation,placeFormationMember,readFormationGrid,reorderFormation,saveFormation} from './formation.js';
import {maxStats} from './stats.js';
import {loadStoredGear,missingEquipment,normalizeEquipment,recommendedEquipment,saveStoredGear} from './equipment.js';
import {openEquipment} from './equipment-view.js';
import {BattleHud,formatUnitHP} from './battle-hud.js';
import {accountBonusSchema,loadAccountBonuses,saveAccountBonuses} from './account-bonuses.js';
import {openAccountBonuses} from './account-bonus-view.js';
import {preBattleBuffs} from './buff-status.js';
import {bindBatchDialog} from './batch-view.js';
import {placeTeamPreset} from './team-presets.js';
import {bindTeamPresets} from './team-presets-view.js';
import {bindHeroPicker,heroAiLabel,heroLabels,heroLevelLabel,setHeroTitle} from './hero-picker.js';
import {weaponNames} from './data/game-labels.js';
const $=s=>document.querySelector(s);
const [roster,options,equipmentCatalog]=await Promise.all(['roster','options','equipment'].map(name=>fetch(`data/${name}.json`).then(r=>r.json())));
const bonusGroups=accountBonusSchema(roster,options);
const graphicsControl=$('#graphics-mode');
graphicsControl.value='portrait';
const randomSeedControl=$('#random-seed'),randomSeedKey='gtcolo.random-seed';
randomSeedControl.checked=localStorage.getItem(randomSeedKey)==='1';
randomSeedControl.onchange=()=>localStorage.setItem(randomSeedKey,randomSeedControl.checked?'1':'0');
const resources=new Map(),damageNumbers=[];
const fixedStep=1/60;
let view,game,matchHud,selected=1,paused=false,speed=1,ready=false,records=[],last=0,lastPaint=0,accumulator=0,postTime=0;
let placements=[],formationGrids=[];
let formationArrows=[],aggroSample=-1;
const svgNS='http://www.w3.org/2000/svg';
const aggroButton=$('#aggro-toggle'),aggroPanel=$('#aggro-panel');
const aggroTitle=aggroPanel.querySelector('strong'),aggroRows=aggroPanel.querySelector('tbody');
aggroButton.onclick=()=>{
 aggroPanel.hidden=!aggroPanel.hidden;
 aggroButton.setAttribute('aria-expanded',String(!aggroPanel.hidden));
 refreshAggro();
};
const targetingOverlay=$('#formation-targeting');
const bethDarkBall=$('#beth-dark-ball');
const openHeroPicker=bindHeroPicker($('#hero-picker'),roster.heroes,portrait,replaceHero);
bindBatchDialog($('#batch-dialog'),$('#batch-open'),async()=>{
 if(!ready)return null;
 const battleResources=new Map(game.units.map(u=>[u.key,u.resource]));
 const snapshot={placements:structuredClone(placements),accountBonuses:game.accountBonuses,bounds:game.bounds};
 await loadActionResources(battleResources.values());
 return {roster,options,equipmentCatalog,resources:battleResources,snapshot};
});
bindTeamPresets($('#team-preset-dialog'),$('#team-presets'),{
 heroes:roster.heroes,catalog:equipmentCatalog,
 getFormation:()=>ready&&game.state==='formation'?{placements,team:game.get(selected).team}:null,
 apply:applyPreset,
});
let dragging=null;
const battleCards=new Map(),cardValues=new WeakMap();
const dpsNumber=new Intl.NumberFormat('zh-CN',{maximumFractionDigits:0});
let dpsSample=-1;
function toast(message){$('#toast').textContent=message;$('#toast').classList.add('show');clearTimeout(toast.timer);toast.timer=setTimeout(()=>$('#toast').classList.remove('show'),3000);}
function progress(s){$('#progress').textContent=s;}
function expireNumbers(now){
 while(damageNumbers[0]?.until<=now)damageNumbers.shift().element.remove();
}
function event(e){
 records.push(e);if(records.length>20000)records.shift();
 matchHud?.record(e,game);
 if(e.type==='action-cancel')view.cancelAction(e);
 if(e.type==='equipment-effect')view.playPreset(game.get(e.unit),e.preset,e.time);
 if(e.type==='stage-effect')view.playPreset(game.get(e.unit),e.preset,e.time,game.get(e.source));
 if(['damage','shield','heal'].includes(e.type)&&view?.fullEffects&&!view.contextLost){
  const u=game.get(e.unit),p=view.map.projectWorld([u.position[0],1.3,u.position[2]]),el=document.createElement('span');
  el.className='float-number '+e.type+(e.critical?' critical':'');
  el.textContent=(e.type==='damage'?'':'+')+Math.round(e.amount);
  el.style.left=p.x+'px';el.style.top=p.y+'px';
  if(damageNumbers.length>=64)damageNumbers.shift().element.remove();
  damageNumbers.push({element:el,until:performance.now()+1000});
  $('#unit-hud').append(el);
 }
 if(['action','ailment','death','finish'].includes(e.type)){
  const u=game?.get(e.unit),names={basic:'普通攻击',role:'角色技能',support:'连锁技能',cwp:'专武技能'};
  const target=e.triggerAilment?game.get(e.target):null;
  const chain=target?` → ${target.hero.name}（${ailmentNames[e.triggerAilment]}）`:'';
  const text=e.type==='action'?`${u.team===0?'我方':'敌方'} ${u.hero.name} · ${names[e.kind]}${chain}`:e.type==='ailment'?`${u.hero.name} · ${ailmentNames[e.kind]}`:e.type==='death'?`${u.hero.name} 倒下`:e.winner===0?'我方胜利':'敌方胜利';
  const li=document.createElement('li');li.textContent=`${e.time.toFixed(2)}s　${text}`;$('#events').prepend(li);while($('#events').children.length>160)$('#events').lastElementChild.remove();
 }
 if(e.type==='finish'){$('#result-text').textContent=e.winner<0?'平局':e.winner===0?'胜利':'败北';$('#phase').textContent='结算中';$('#pause').disabled=true;}
}
function cards(){
 battleCards.clear();dpsSample=-1;
 for(const team of [0,1]){
  const host=team===0?$('#blue-team'):$('#red-team');host.replaceChildren();
  game.units.filter(u=>u.team===team).forEach((u,index)=>{
   const b=document.createElement('button');b.className='hero-card '+(team?'red ':'')+(u.id===selected?'selected':'');b.dataset.id=u.id;b.setAttribute('aria-label',`${u.hero.name}，队伍第 ${index+1} 位${u.leader?'，队长':''}`);
   b.innerHTML='<canvas width="80" height="80"></canvas><strong></strong><small></small><span class="hero-ai"></span><div class="card-hp"><i></i></div><span class="card-health-value"></span><span class="card-dps" title="本局累计伤害除以已过战斗时间">DPS 0</span><span class="crown"></span>';
   const missing=missingEquipment(u.equipment,u.hero);
   if(missing.length){
    const dot=document.createElement('span');dot.className='gear-missing';dot.title='空装备格 '+missing.join('、');dot.setAttribute('aria-label',dot.title);b.append(dot);
    b.setAttribute('aria-label',b.getAttribute('aria-label')+'，'+dot.title);
   }
   b.querySelector('strong').textContent=u.hero.name;b.querySelector('small').textContent=heroLevelLabel(u.hero);b.querySelector('.crown').textContent=u.leader?'♛':'';
   const ai=b.querySelector('.hero-ai');ai.textContent=heroAiLabel(u.hero);ai.title=u.hero.ai?.Name??'';
   b.onclick=()=>selectMember(u.id);
   b.addEventListener('dragstart',event=>startFormationDrag(event,u.id));
   b.addEventListener('dragend',finishFormationDrag);
   host.append(b);portrait(b.querySelector('canvas'),u.hero).catch(()=>{});
   battleCards.set(u.id,b);
   refreshCardHealth(b,u);
  });
 }
}
function refreshCardHealth(card,unit){
 const before=cardValues.get(card);
 if(before?.hp===unit.hp&&before.maxHp===unit.maxHp)return;
 cardValues.set(card,{hp:unit.hp,maxHp:unit.maxHp});
 const text=card.querySelector('.card-health-value'),value=formatUnitHP(unit);
 if(text.textContent!==value){text.textContent=value;text.setAttribute('aria-label',`生命 ${value}`);}
 card.querySelector('.card-hp i').style.width=(unit.hp/unit.maxHp*100)+'%';
 card.classList.toggle('fallen',unit.hp<=0);
 card.setAttribute('aria-description',`生命 ${value}`);
}
function refreshCardDps(){
 const sample=game.state==='finished'?Infinity:Math.floor(game.time*4);
 if(sample===dpsSample)return;
 dpsSample=sample;
 for(const unit of game.units){
  const text=battleCards.get(unit.id)?.querySelector('.card-dps');
  const value='DPS '+dpsNumber.format(game.time>0?unit.metrics.damage/game.time:0);
  if(text&&text.textContent!==value)text.textContent=value;
 }
}
function selectMember(id){
 selected=id;
 for(const card of document.querySelectorAll('.hero-card'))card.classList.toggle('selected',Number(card.dataset.id)===id);
 updateFormationControls();
 refreshAggro();
}
function refreshAggro(){
 if(aggroPanel.hidden||!game||game.state==='formation')return;
 const observer=game.get(selected);
 const title=`${observer.team?'敌方':'我方'} · ${observer.hero.name}`;
 GTI18n.setText(aggroTitle,title);
 const enemies=game.units.filter(unit=>unit.team!==observer.team);
 for(const [index,enemy] of enemies.entries()){
  const row=aggroRows.rows[index]??aggroRows.insertRow();
  if(!row.cells.length)for(let i=0;i<3;i++)row.insertCell();
  const locked=observer.targetId===enemy.id;
  row.classList.toggle('locked',locked);
  const values=[`${index+1} · ${enemy.hero.name}`,dpsNumber.format(game.aggroValue(observer,enemy.id)),
   locked?'当前锁定':enemy.hp<=0?'阵亡':''];
  for(const [cell,value] of values.entries())GTI18n.setText(row.cells[cell],value);
 }
 while(aggroRows.rows.length>enemies.length)aggroRows.deleteRow(-1);
}

function updateFormationControls(){
 const canEdit=ready&&game?.state==='formation';
 const unit=placements[selected-1];
 $('#formation-controls').hidden=!canEdit;
 $('#formation-board').hidden=!canEdit;
 targetingOverlay.style.display=canEdit?'':'none';
 aggroButton.disabled=!ready||canEdit;
 if(aggroButton.disabled){
  aggroPanel.hidden=true;
  aggroButton.setAttribute('aria-expanded','false');
 }
 $('#equipment').disabled=!canEdit;
 $('#auto-equip').disabled=!canEdit;
 $('#account-bonuses').disabled=!canEdit;
 $('#team-presets').disabled=!canEdit;
 randomSeedControl.disabled=!canEdit;
 $('#batch-open').disabled=!ready;
 $('#pick-hero').disabled=!canEdit;
 bethDarkBall.closest('label').hidden=!canEdit||unit?.key!=='invaderknight';
 bethDarkBall.checked=unit?.bethDarkBall!==false;
 for(const card of document.querySelectorAll('.hero-card'))card.draggable=canEdit;
 $('#order-earlier').disabled=!unit||placements[selected-2]?.team!==unit.team;
 $('#order-later').disabled=!unit||placements[selected]?.team!==unit.team;
 if(canEdit)refreshFormationBoard();
}

function placeSelected(team,cell,id=selected){
 if(!ready||game.state!=='formation')return;
 const unit=game.get(id);
 if(unit.team!==team){toast('请选择这一方的角色');return;}
 for(const index of placeFormationMember(placements,id-1,team,cell,formationGrids)){
  const {cell,position,facing}=placements[index];
  Object.assign(game.get(index+1),{cell,position:position.slice(),origin:position.slice(),facing});
 }
 selectMember(id);
 saveFormation(placements);
}

function startFormationDrag(event,id){
 if(!ready||game.state!=='formation'||!game.get(id)){event.preventDefault();return;}
 dragging=id;
 event.dataTransfer.effectAllowed='move';
 event.dataTransfer.setData('text/plain',String(id));
 selectMember(id);
}

function finishFormationDrag(){dragging=null;refreshFormationBoard();}

function buildFormationBoard(){
 const host=$('#formation-board');
 for(const [team,grid] of formationGrids.entries()){
  for(const [cell] of grid.entries()){
   const button=document.createElement('button');
   button.type='button';button.className='formation-cell';
   Object.assign(button.dataset,{team,cell,positionId:cell+1});
   button.addEventListener('click',()=>{
    const occupant=Number(button.dataset.occupant);
    if(game.get(selected).team!==team&&occupant)selectMember(occupant);
    else placeSelected(team,cell);
   });
   button.addEventListener('dragstart',event=>startFormationDrag(event,Number(button.dataset.occupant)));
   button.addEventListener('dragend',finishFormationDrag);
   button.addEventListener('dragover',event=>{
    if(dragging&&game.get(dragging).team===team){event.preventDefault();event.dataTransfer.dropEffect='move';button.classList.add('drop-target');}
   });
   button.addEventListener('dragleave',()=>button.classList.remove('drop-target'));
   button.addEventListener('drop',event=>{
    event.preventDefault();
    if(dragging&&game.get(dragging).team===team)placeSelected(team,cell,dragging);
    finishFormationDrag();
   });
   host.append(button);
  }
 }
 const observer=new ResizeObserver(()=>requestAnimationFrame(positionFormationBoard));
 observer.observe($('#arena'));
}

function positionFormationBoard(){
 for(const button of $('#formation-board').children){
  const point=view.map.projectWorld(formationGrids[button.dataset.team][button.dataset.cell].position);
  button.style.left=point.x+'px';button.style.top=point.y+'px';
 }
 for(const {from,to,arrow} of formationArrows){
  const a=view.map.projectWorld(game.get(from).position),b=view.map.projectWorld(game.get(to).position);
  const dx=b.x-a.x,dy=b.y-a.y,length=Math.hypot(dx,dy);
  if(length<10){arrow.setAttribute('d','');continue;}
  const x=dx/length,y=dy/length,pad=Math.min(22,length/4),bend=Math.min(28,length*.14);
  const ax=a.x+x*pad,ay=a.y+y*pad,bx=b.x-x*pad,by=b.y-y*pad;
  const cx=(ax+bx)/2-y*bend,cy=(ay+by)/2+x*bend;
  const angle=Math.atan2(by-cy,bx-cx),head=7;
  const wing=offset=>`${bx-head*Math.cos(angle+offset)} ${by-head*Math.sin(angle+offset)}`;
  arrow.setAttribute('d',`M${ax} ${ay} Q${cx} ${cy} ${bx} ${by} M${wing(.58)} L${bx} ${by} ${wing(-.58)}`);
 }
}

function refreshFormationBoard(){
 if(!ready||game.state!=='formation')return;
 const targets=new Map(game.openingTargets());
 for(const button of $('#formation-board').children){
  const team=Number(button.dataset.team),cell=Number(button.dataset.cell);
  const occupants=game.units.filter(unit=>unit.team===team);
  const order=occupants.findIndex(unit=>unit.cell===cell);
  const occupant=occupants[order];
  button.dataset.occupant=occupant?.id??'';
  button.draggable=!!occupant;
  button.textContent=occupant?String(order+1):'·';
  button.classList.toggle('occupied',!!occupant);
  if(!dragging)button.classList.remove('drop-target');
  button.setAttribute('aria-pressed',String(occupant?.id===selected));
  button.title=`${team?'敌方':'我方'}原生站位 ${cell+1}，${occupant?.hero.name??'空位'}`;
  const target=game.get(targets.get(occupant?.id));
  if(target)button.title+=`，初始锁定 ${target.hero.name}`;
  button.setAttribute('aria-label',button.title);
 }
 formationArrows=[...targets].filter(([,to])=>to!=null).map(([from,to])=>{
  const arrow=document.createElementNS(svgNS,'path');
  arrow.dataset.team=game.get(from).team;arrow.classList.toggle('selected',from===selected);
  return {from,to,arrow};
 });
 targetingOverlay.replaceChildren(...formationArrows.map(({arrow})=>arrow));
 positionFormationBoard();
}

function changeOrder(offset){
 if(!ready||game.state!=='formation')return;
 const index=reorderFormation(placements,selected-1,offset);
 if(index===selected-1)return;
 selected=index+1;
 const previous=game.units;
 game.reset(placements);
 saveFormation(placements);
 view.rebindFormation(previous,game.units);
 cards();
 updateFormationControls();
}
let portraitData;
function loadPortraitAtlas(){
 return portraitData??=Promise.all([
  GTResources.fetch('/gtlibrary/gtatlas/assets/portraits.json').then(response=>{
   if(!response.ok)throw Error('头像图集索引读取失败：HTTP '+response.status);
   if(response.headers.get('content-type')?.includes('text/html'))throw Error('头像图集索引返回了 HTML');
   return response.json();
  }),
  GTResources.image('/gtlibrary/gtatlas/assets/portraits.png')
 ]).catch(error=>{portraitData=null;throw error;});
}
async function portrait(canvas,h){
 const[data,image]=await loadPortraitAtlas(),entry=data.frames[h.spec.Name]||data.frames[h.appearance??h.profile.sourceResource]||data.frames[h.spec.Name.replace('_myth','')];if(!entry)return;
 const f=entry.frame,ctx=canvas.getContext('2d');ctx.imageSmoothingEnabled=false;ctx.drawImage(image,f.x,f.y,f.w,f.h,0,0,80,80);
}
async function reset(){
 if(!game||!view)return;ready=false;graphicsControl.disabled=true;updateFormationControls();$('#loading').hidden=false;progress('放置原生角色…');$('#start').disabled=true;$('#reset').disabled=true;
 const keys=new Set(placements.map(p=>p.key));
 await loadResources(roster.heroes.filter(hero=>keys.has(hero.key)),progress,resources);
 game.reset(placements);game.bounds=view.bounds;records=[];expireNumbers(Infinity);$('#events').replaceChildren();$('#result').hidden=true;$('#phase').textContent='布阵';$('#clock').textContent='02:00';paused=false;$('#pause').textContent='暂停';
 await view.reset(game.units);
 for(const key of resources.keys())if(!keys.has(key))resources.delete(key);
 cards();ready=true;graphicsControl.disabled=false;$('#loading').hidden=true;$('#start').disabled=false;$('#reset').disabled=false;$('#pause').disabled=true;$('#hint').hidden=false;
 $('#battle-hud').hidden=false;matchHud.update(game);
 postTime=0;accumulator=0;updateFormationControls();
}
async function applyPreset(preset,team){
 const previous=placements,previousSelected=selected;
 placements=placeTeamPreset(preset,team,placements,formationGrids);
 selected=placements.findIndex(placement=>placement.team===team)+1;
 try{await reset();}
 catch(error){
  placements=previous;selected=previousSelected;
  try{await reset();}
  catch(recoveryError){fail(recoveryError);}
  throw error;
 }
 saveFormation(placements);
 saveStoredGear(placements);
}
graphicsControl.onchange=async()=>{
 if(!ready)return;
 const previous=view.mode,next=graphicsControl.value;
 ready=false;graphicsControl.disabled=true;$('#reset').disabled=true;$('#again').disabled=true;
 updateFormationControls();$('#loading').hidden=false;progress('切换画面…');
 try{
  await view.setGraphics(next,game.units);
  expireNumbers(Infinity);
 }catch(error){
  graphicsControl.value=previous;
  try{await view.setGraphics(previous,game.units);toast('切换画面失败：'+error.message);}
  catch(recovery){fail(recovery);return;}
 }
 ready=true;graphicsControl.disabled=false;$('#reset').disabled=false;$('#again').disabled=false;$('#loading').hidden=true;
 updateFormationControls();
};
$('#start').onclick=async()=>{
 if(!ready||game.state!=='formation')return;
 $('#start').disabled=true;
 const actions=game.units.map(u=>u.resource);
 if(actions.some(resource=>!resource.index)){
  ready=false;graphicsControl.disabled=true;$('#reset').disabled=true;
  updateFormationControls();$('#loading').hidden=false;progress('读取原生对局动作…');
  try{await loadActionResources(actions);}
  catch(error){$('#start').disabled=false;toast('对局动作读取失败：'+error.message);return;}
  finally{
   ready=true;graphicsControl.disabled=false;$('#reset').disabled=false;$('#loading').hidden=true;
   updateFormationControls();
  }
 }
 const seed=randomSeedControl.checked?crypto.getRandomValues(new Uint32Array(1))[0]:undefined;
 game.start(seed);updateFormationControls();$('#phase').textContent='战斗中';
 $('#pause').disabled=false;$('#hint').hidden=true;
};
$('#order-earlier').onclick=()=>changeOrder(-1);
$('#order-later').onclick=()=>changeOrder(1);
bethDarkBall.onchange=()=>{
 const member=placements[selected-1];
 if(!ready||game.state!=='formation'||member?.key!=='invaderknight')return;
 if(bethDarkBall.checked)delete member.bethDarkBall;
 else member.bethDarkBall=false;
 const previous=game.units;
 game.reset(placements);
 view.rebindFormation(previous,game.units);
 cards();
 updateFormationControls();
 saveFormation(placements);
};
$('#pick-hero').onclick=()=>{
 if(!ready||game.state!=='formation')return;
 const member=placements[selected-1];
 openHeroPicker(member,placements.filter(p=>p.team===member.team));
};
async function replaceHero(member,hero){
 const previous={key:member.key,equipment:member.equipment,bethDarkBall:member.bethDarkBall};
 const gear=loadStoredGear(equipmentCatalog);
 member.key=hero.key;
 delete member.bethDarkBall;
 member.equipment=normalizeEquipment(gear[`${member.team}:${hero.key}`],equipmentCatalog,hero);
 try{await reset();saveFormation(placements);}
 catch(error){
  Object.assign(member,previous);
  try{await reset();toast(`${hero.name}载入失败：${error.message}`);}
  catch(recoveryError){fail(recoveryError);}
 }
}
$('#account-bonuses').onclick=()=>{
 if(!ready||game.state!=='formation')return;
 openAccountBonuses($('#account-dialog'),{groups:bonusGroups,settings:game.accountBonuses,team:game.get(selected).team,apply:settings=>{
  const previous=game.units;
  game.accountBonuses=settings;
  saveAccountBonuses(settings);
  game.reset(placements);
  view.rebindFormation(previous,game.units);
  cards();
  selectMember(selected);
 }});
};
$('#equipment').onclick=()=>{
 if(!ready||game.state!=='formation')return;
 openEquipment($('#equipment-dialog'),{catalog:equipmentCatalog,placements,units:game.units,selected,
  onPreview:(unit,gear,relicSet)=>{
   const stats=maxStats(unit.hero,roster,options,gear,equipmentCatalog,relicSet,game.accountBonuses[unit.team]);
   const hp=game.roomHp(stats,unit.leader,game.buffValue(unit,'HpScale','HpScale'));
   return {...stats,hp,defense:stats.defense*(1+game.buffValue(unit,'DefenseScale','DefenseScale'))};
  },
  onApply:applyGear});
};
function applyGear(drafts,id){
 for(const [index,gear] of drafts.entries())placements[index].equipment=gear;
 saveStoredGear(placements);
 const previous=game.units;
 game.reset(placements);
 view.rebindFormation(previous,game.units);
 selected=id;
 cards();
 selectMember(id);
}
$('#auto-equip').onclick=()=>{
 if(!ready||game.state!=='formation')return;
 const unit=game.get(selected),drafts=placements.map(p=>p.equipment);
 drafts[selected-1]=recommendedEquipment(drafts[selected-1],equipmentCatalog,unit.hero,unit.leader);
 applyGear(drafts,selected);
 toast(`${unit.hero.name}已应用${unit.leader?'主控':'队员'}配装`);
};
$('#close-equipment').onclick=()=>$('#equipment-dialog').close();
$('#pause').onclick=()=>{paused=!paused;$('#pause').textContent=paused?'继续':'暂停';};
$('#reset').onclick=()=>{reset().catch(fail);};$('#again').onclick=()=>{reset().catch(fail);};
$('#speed').onchange=e=>speed=Number(e.target.value);
$('#log-toggle').onclick=()=>$('#log').hidden=!$('#log').hidden;
$('#export').onclick=()=>{const blob=new Blob([JSON.stringify({version:1,seed:game?.seed,formation:placements,accountBonusVersion:2,accountBonuses:game?.accountBonuses,events:records},null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='gtcolo-battle.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
$('#world').addEventListener('pointerup',e=>{
 if(!ready||game.state!=='formation')return;const p=view.worldAt(e),u=game.get(selected);if(!p||!u)return;
 const cell=formationCellAt(formationGrids[u.team],p);
 if(cell>=0)placeSelected(u.team,cell);
});
$('#details').onclick=()=>{
 if(!game)return;const u=game.get(selected),h=u.hero,host=$('#character-content');host.replaceChildren();const title=document.createElement('h2');setHeroTitle(title,h);host.append(title);
 const line=document.createElement('p');line.textContent=`${heroLevelLabel(h)} · ${heroLabels(h).join(' · ')} · 满突破 ${h.growth.limitBreaks} · 满祝福 ${h.growth.blessLevel} · 满刻印专武`;host.append(line);
 if(h.key==='invaderknight'){
  const setting=document.createElement('p');setting.textContent=`六星觉醒 · 黑暗球${u.bethDarkBall===false?'关闭':'启用'}`;host.append(setting);
 }
 const attackScale=game.attackScale(u),critical=Math.max(0,Math.min(1,game.critical(u)));
 const details=[['竞技场生命',u.maxHp],['攻击',u.stats.attack*attackScale],['防御',game.defense(u)],['每秒伤害',u.stats.dps*attackScale*(1+critical*(1+u.stats.values.criticalScale+game.buffValue(u,'CriticalMultiplierScale','CriticalScale')))],['恢复能力',game.recovery(u)],['暴击率',Math.round(critical*100)+'%'],['专武冷却',game.cwpCooldown(u).toFixed(2)+'秒']];
 const stats=document.createElement('div');stats.className='stat-grid';
 for(const [label,value] of details){const el=document.createElement('span');el.textContent=label+'　'+(typeof value==='number'?Math.round(value).toLocaleString():value);stats.append(el);}
 host.append(stats);
 if(game.state==='formation')appendOpeningBonuses(host,u);
 const skills=h.wiki.skills.map(skill=>h.key==='fallenqueen'&&skill.kind==='队长技能'?{...skill,name:'命运地平线'}:skill);
 if(h.key==='bridge_driver')skills.push(
  {kind:'普通攻击',name:'清理轨道咯！'},
  {kind:'角色技能',name:'车票盖章，砰！'},
  {kind:'队长技能',name:'列车出发啦！'}
 );
 const weapon=document.createElement('p');
 weapon.textContent='专属武器 · '+weaponNames[h.key];
 host.append(weapon);
 const weaponSkill={kind:'专武技能',...h.weapon.skill};
 if(h.key==='bridge_driver')weaponSkill.name='特快列车长';
 for(const skill of [...skills,weaponSkill,...h.weapon.effects.map(s=>({kind:'专武效果',...s}))]){
  const heading=document.createElement('h3');heading.textContent=skill.kind+' · '+skill.name;host.append(heading);
  if(skill.description){const p=document.createElement('p');p.textContent=skill.description;host.append(p);}
 }
 const note=document.createElement('p');note.textContent='美术和特效来自相邻 GTLibrary。战斗规则和校验范围见项目 README。';host.append(note);$('#character-dialog').showModal();
};
function appendOpeningBonuses(host,u){
 const section=document.createElement('section'),heading=document.createElement('h3'),list=document.createElement('dl');
 heading.textContent='实际赛前增益';list.className='opening-bonuses';
 const labels={attack:'攻击',defense:'防御',hp:'生命',skill:'技能伤害',critical:'暴击率'};
 const sources={ItemCollection:'道具图鉴',HeroCollection:'英雄图鉴',GuardianLevel:'守护者等级',GuardianMastery:'守护者精通'};
 const pct=new Intl.NumberFormat('zh-CN',{style:'percent',maximumFractionDigits:2,signDisplay:'always'});
 const add=(label,text)=>{
  const name=document.createElement('dt'),value=document.createElement('dd');
  name.textContent=label;value.textContent=text;list.append(name,value);
 };
 for(const row of u.stats.accountBonuses){
  const name=row.id===row.section?row.label:`${sources[row.section]} · ${row.label}`;
  add(name,Object.entries(row.values).map(([stat,value])=>`${labels[stat]} ${pct.format(value)}`).join('、'));
 }
 const leader=game.leaderOpeningBuff(u);
 const auras=preBattleBuffs(u,leader);
 for(const row of auras)add(row.key===leader?.spec.Name?'队长开花增益':'队伍光环',row.label);
 const relic=u.stats.relicSetBonus;
 if(relic)add('遗物套装',`${labels[relic.stat]} ${pct.format(relic.value)}`);
 const shields=u.stats.battleStartShieldRates;
 if(shields.length)add('开战护盾',shields.map(rate=>`${Math.round(u.maxHp*rate).toLocaleString('zh-CN')}（${pct.format(rate)} 生命）`).join('、'));
 section.append(heading,list);host.append(section);
}
$('#close-dialog').onclick=()=>$('#character-dialog').close();
function fail(error){console.error(error);ready=false;$('#loading').hidden=false;$('#loading strong').textContent='加载中断';progress(error.message);toast(error.message);}
async function boot(){
 view=new NativeView($('#world'),$('#unit-hud'),resources,progress,portrait,graphicsControl.value);
 await Promise.all([view.init(),loadPortraitAtlas()]);
 formationGrids=readFormationGrid(view.doc);placements=initialFormation(roster.heroes,formationGrids,loadFormation());
 const savedGear=loadStoredGear(equipmentCatalog);
 for(const p of placements)p.equipment=normalizeEquipment(savedGear[`${p.team}:${p.key}`],equipmentCatalog,roster.heroes.find(h=>h.key===p.key));
 buildFormationBoard();
 matchHud=new BattleHud($('#battle-hud'));
 game=new Colosseum(roster,resources,options,{
  equipmentCatalog,accountBonuses:loadAccountBonuses(bonusGroups),onEvent:event,
  onAction:(u,module,options)=>view.play(u,module,options),
  projectileEffects:(u,origin,start,options)=>view.fullEffects?
   (tracks,flight)=>view.playProjectileEffects(u,origin,start,options,tracks,flight):null,
 });await reset();
 window.GTColo={game,view,roster};requestAnimationFrame(loop);
}
function loop(now){
 try{
  const dt=last?Math.min(.1,(now-last)/1000):0;last=now;
  if(ready){
   expireNumbers(now);
   if(!paused&&!view.contextLost&&game.state==='running'){
    accumulator=Math.min(.25,accumulator+dt*speed);
    for(let steps=0;steps<8&&accumulator>=fixedStep&&game.state==='running';steps++){
     game.tick(fixedStep);accumulator-=fixedStep;
    }
   }
   if(game.state==='finished'){
    postTime+=dt;
    if(postTime>=resultDelay&&$('#result').hidden){$('#result').hidden=false;$('#battle-hud').hidden=true;$('#phase').textContent='战斗结束';}
   }
   if(now-lastPaint>=1000*fixedStep-1){
    lastPaint=now;
    view.render(game,game.time+postTime);
    matchHud.update(game);
    for(const u of game.units){const card=battleCards.get(u.id);if(card)refreshCardHealth(card,u);}
    refreshCardDps();
    const sample=Math.floor(game.time*10);
    if(sample!==aggroSample){aggroSample=sample;refreshAggro();}
   }
  }
  requestAnimationFrame(loop);
 }catch(error){fail(error);}
}
boot().catch(fail);
