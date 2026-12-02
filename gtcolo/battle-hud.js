import {unitBuffs} from './buff-status.js';

const clamp=value=>Math.max(0,Math.min(1,value));
const hpNumber=new Intl.NumberFormat('zh-CN',{maximumFractionDigits:0});
const atlasRoot='/gtlibrary/gtatlas/assets/';
const ailmentNames={down:'击倒',poison:'重伤',aerial:'击飞'};
const chainIcons={down:'down',poison:'poison',aerial:'air',all:'all'};
const colors={hp:['#00ff00','#ff0000'],shield:'#a1a1a1',mana:'#06f9d0',manaBackground:'#026453'};
const fieldSprites={frame:'box_hpmp.png',hp:'box_hpbar_in_hp.psd',mana:'box_hpbar_in_mana.psd'};

let battleAtlas;
let chainAtlas;
const tiles=new Map();
async function loadAtlas(name) {
 const [index,image]=await Promise.all([
  GTResources.fetch(`${atlasRoot}${name}.json`).then(response=>response.json()),
  GTResources.image(`${atlasRoot}${name}.png`),
 ]);
 return {frames:index.frames,image};
}
function loadHudArt() {
 battleAtlas??=loadAtlas('battle').then(atlas=>{battleAtlas=atlas;}).catch(()=>{battleAtlas=false;});
 chainAtlas??=loadAtlas('MainUiS3').then(atlas=>{chainAtlas=atlas;}).catch(()=>{chainAtlas=false;});
}

export function formatUnitHP(unit) {
 return `${hpNumber.format(Math.max(0,unit.hp))} / ${hpNumber.format(unit.maxHp)}`;
}

export function partyHealth(units, team) {
 let hp=0,max=0;
 for(const unit of units)if(unit.team===team){hp+=Math.max(0,unit.hp);max+=unit.maxHp;}
 const ratio=max>0?clamp(hp/max):0;
 const percent=ratio>0?Math.max(1,Math.round(ratio*100)):0;
 return {hp,max,ratio,percent};
}

// UIHPBarSprite.UpdateBar (0x8ba7ca0). Overflow is drawn above a full HP
// layer and the ordinary shield layer is drawn behind the colored HP.
export function unitHealthLayers(unit) {
 const hp=unit.maxHp>0?clamp(unit.hp/unit.maxHp):0;
 const shield=unit.maxHp>0?Math.max(0,unit.shield/unit.maxHp):0;
 const combined=hp+shield;
 return combined>1?{hp:1,shield:clamp(combined-1),overflow:true}:{hp,shield:combined,overflow:false};
}

export function leaderCooldown(unit) {
 const cost=unit.weaponManaCost;
 if(!unit.leader||unit.hp<=0||!(cost>0))return null;
 const missing=cost-unit.weaponMana;
 const remaining=missing<=0?0:unit.weaponManaRate>0?missing/unit.weaponManaRate:Infinity;
 return {ratio:clamp(unit.weaponMana/cost),remaining};
}

function texture(atlas, name, tint) {
 const key=`${name}:${tint??''}`;
 const frame=atlas?.frames?.[name]?.frame;
 if(!frame)return null;
 if(!tiles.has(key)) {
  const tile=Object.assign(document.createElement('canvas'),{width:frame.w,height:frame.h}),ctx=tile.getContext('2d');
  ctx.drawImage(atlas.image,frame.x,frame.y,frame.w,frame.h,0,0,frame.w,frame.h);
  if(tint){
   ctx.globalCompositeOperation='multiply';ctx.fillStyle=tint;ctx.fillRect(0,0,tile.width,tile.height);
   ctx.globalCompositeOperation='destination-in';ctx.drawImage(atlas.image,frame.x,frame.y,frame.w,frame.h,0,0,frame.w,frame.h);
  }
  tiles.set(key,tile);
 }
 return tiles.get(key);
}

function drawGauge(context,name,color,x,y,width,height,side,ratio=1) {
 const fill=width*ratio;
 if(fill<=0)return;
 const sprite=texture(battleAtlas,name,color);
 context.save();
 context.beginPath();context.rect(x,y,fill,height);context.clip();
 if(sprite){
  const {width:sourceWidth,height:sourceHeight}=sprite;
  context.drawImage(sprite,0,0,side,sourceHeight,x,y,side,height);
  context.drawImage(sprite,side,0,sourceWidth-2*side,sourceHeight,x+side,y,width-2*side,height);
  context.drawImage(sprite,sourceWidth-side,0,side,sourceHeight,x+width-side,y,side,height);
 }else{
  context.fillStyle=color??'#17140e';context.fillRect(x,y,fill,height);
 }
 context.restore();
}

export function createUnitHud(unit) {
 loadHudArt();
 const label=document.createElement('div');
 label.className=`unit-hud ${unit.team===0?'blue':'red'}`;
 label.innerHTML='<span class="unit-name"></span><div class="unit-vitals"><canvas class="unit-field-gauge" width="62" height="18" aria-hidden="true"></canvas><span class="unit-hp-value"></span><div class="unit-buffs" aria-label="生效中的增益与减益" hidden></div></div><canvas class="ailment-icon" width="72" height="72" hidden aria-hidden="true"></canvas><span class="unit-state"></span>';
 bindUnitHud(label,unit);
 return label;
}

export function bindUnitHud(label,unit) {
 label.dataset.id=unit.id;
 label.querySelector('.unit-name').textContent=(unit.leader?'♛ ':'')+unit.hero.name;
}

const fieldPaint=new WeakMap();
const buffPaint=new WeakMap();
function updateBuffIcons(host,unit,now){
 if(!chainAtlas?.frames||!battleAtlas?.frames)return;
 const rows=unitBuffs(unit,now),stamp=JSON.stringify(rows);
 if(buffPaint.get(host)===stamp)return;
 buffPaint.set(host,stamp);
 host.hidden=!rows.length;
 const prior=new Map([...host.children].map(el=>[el.dataset.buff,el]));
 const items=rows.map(row=>{
  let item=prior.get(row.key);
  if(!item){
   item=document.createElement('span');
   item.dataset.buff=row.key;
   item.innerHTML='<canvas width="18" height="18" aria-hidden="true"></canvas><small aria-hidden="true"></small>';
  }
  item.classList.toggle('negative',row.negative);
  item.title=row.label+(row.seconds==null?'':' · '+row.seconds+' 秒');
  item.setAttribute('aria-label',item.title);
  const canvas=item.firstElementChild;
  if(canvas.dataset.icon!==row.icon){
   canvas.dataset.icon=row.icon;
   const art=texture(chainAtlas,row.icon)||texture(battleAtlas,row.icon)||texture(battleAtlas,'buff_default.png');
   const ctx=canvas.getContext('2d');
   ctx.clearRect(0,0,18,18);ctx.imageSmoothingEnabled=false;
   if(art)ctx.drawImage(art,0,0,18,18);
  }
  item.lastElementChild.textContent=row.stacks>1?row.stacks:'';
  return item;
 });
 if(items.length!==host.children.length||items.some((item,i)=>item!==host.children[i]))host.replaceChildren(...items);
}
export function updateUnitHud(label,unit,now,fieldPosition,upperPosition,scale) {
 label.style.transform=`translate(${fieldPosition.x}px,${fieldPosition.y}px)`;
 label.style.setProperty('--unit-head-y',`${upperPosition.y-fieldPosition.y}px`);
 label.style.setProperty('--unit-head-x',`${upperPosition.x-fieldPosition.x}px`);
 label.style.setProperty('--unit-track-width',`${62*.0125*scale}px`);
 const hpText=hpNumber.format(Math.max(0,unit.hp)),full=formatUnitHP(unit),text=label.querySelector('.unit-hp-value');
 if(text.textContent!==hpText)text.textContent=hpText;
 if(text.title!==full){text.title=full;text.setAttribute('aria-label',`生命 ${full}`);}
 updateBuffIcons(label.querySelector('.unit-buffs'),unit,now);
 const canvas=label.querySelector('.unit-field-gauge'),parts=unitHealthLayers(unit),mana=leaderCooldown(unit);
 const stamp=[unit.team,parts.hp,parts.shield,parts.overflow,mana?.ratio??-1,!!battleAtlas?.frames].join('/');
 if(fieldPaint.get(canvas)===stamp)return;
 fieldPaint.set(canvas,stamp);
 canvas.dataset.hpFill=parts.hp;
 canvas.dataset.shieldFill=parts.shield;
 canvas.dataset.shieldOverflow=String(parts.overflow);
 canvas.dataset.cooldownFill=mana?.ratio??'';
 const ctx=canvas.getContext('2d');
 ctx.clearRect(0,0,62,18);ctx.imageSmoothingEnabled=false;
 drawGauge(ctx,fieldSprites.frame,null,0,0,62,18,5);
 if(!parts.overflow)drawGauge(ctx,fieldSprites.hp,colors.shield,2,2,58,8,3,parts.shield);
 drawGauge(ctx,fieldSprites.hp,colors.hp[unit.team],2,2,58,8,3,parts.hp);
 if(parts.overflow)drawGauge(ctx,fieldSprites.hp,colors.shield,2,2,58,8,3,parts.shield);
 if(mana){
  drawGauge(ctx,fieldSprites.mana,colors.manaBackground,2,12,58,4,3);
  drawGauge(ctx,fieldSprites.mana,colors.mana,2,12,58,4,3,mana.ratio);
 }
}

function drawChain(canvas,kind) {
 const ctx=canvas.getContext('2d'),suffix=chainIcons[kind];
 ctx.clearRect(0,0,61,71);ctx.imageSmoothingEnabled=false;
 if(!suffix)return;
 const outer=texture(chainAtlas,`frame_hexa_skill_combo_${suffix}_00`);
 const icon=texture(chainAtlas,`actbtn_combo_ic_${suffix}`);
 if(outer)ctx.drawImage(outer,0,0,61,71);
 if(icon)ctx.drawImage(icon,12,17,37,37);
}

export class BattleHud {
 constructor(host) {
  this.host=host;
  this.panes=[...host.querySelectorAll('.party-vitals')];
  this.clock=host.querySelector('#clock');
  this.chainEvents=[null,null];
  this.chainPaint=new WeakMap();
  loadHudArt();
 }
 record(event,game) {
  if(event.type==='reset'){this.chainEvents=[null,null];return;}
  if(event.type==='action'&&event.kind==='support') {
   const unit=game.get(event.unit);
   this.chainEvents[unit.team]={unit,kind:event.triggerAilment,until:unit.action?.end??(event.time+.5)};
  }
 }
 update(game) {
  const seconds=Math.ceil(game.remainingTime),clock=`${String(Math.floor(seconds/60)).padStart(2,'0')}:${String(seconds%60).padStart(2,'0')}`;
  if(this.clock.textContent!==clock)this.clock.textContent=clock;
  for(const [team,pane] of this.panes.entries()){
   const health=partyHealth(game.units,team),bar=pane.querySelector('.party-health'),fill=pane.querySelector('.party-fill');
   const percent=pane.querySelector('.party-percent'),text=`${health.percent}%`;
   fill.style.transform=`scaleX(${health.ratio})`;
   if(percent.textContent!==text)percent.textContent=text;
   bar.setAttribute('aria-valuenow',health.percent);
   bar.setAttribute('aria-valuetext',`${hpNumber.format(health.hp)} / ${hpNumber.format(health.max)}`);
   const prompt=pane.querySelector('.party-chain'),lead=game.units.find(unit=>unit.team===team&&unit.leader&&unit.hp>0);
   const target=lead&&game.state==='running'?game.chainHudTarget(lead):null;
   const member=target&&game.chainCaster(lead,target);
   const event=this.chainEvents[team],display=game.state==='running'?(event?.until>game.time?event:member?{unit:member,kind:target.ailment.kind}:null):null;
   prompt.hidden=!display;
   if(!display)continue;
   const label=prompt.querySelector('span'),message=`${display.unit.hero.name} · ${ailmentNames[display.kind]??'全异常'}连锁`;
   if(label.textContent!==message)label.textContent=message;
   const canvas=prompt.querySelector('canvas'),stamp=`${display.kind}:${!!chainAtlas?.frames}`;
   if(this.chainPaint.get(canvas)!==stamp){drawChain(canvas,display.kind);this.chainPaint.set(canvas,stamp);}
  }
 }
}
