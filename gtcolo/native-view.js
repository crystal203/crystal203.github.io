import * as THREE from '/gtlibrary/vendor/three.module.js';
import {loadMapRuntime} from '/gtlibrary/gtmap/load-map.js';
import {resolveFacing} from '/gtlibrary/gtfx/targeting.js';
import {screenMeshCoverage} from '/gtlibrary/gtfx/screen-viewport.js?arena-cover=3';
import {characterSize,readArenaWalls} from './movement.js';
import {battlePose,deathHold,resultDelay} from './battle-presentation.js';
import {bindUnitHud,createUnitHud,updateUnitHud} from './battle-hud.js';
import {battleStyleFor} from './equipment.js';
import {completeCombatPlans} from './native-combat-resources.js';

const get=async url=>{const r=await GTResources.fetch(url);if(!r.ok)throw Error(`${url} HTTP ${r.status}`);return r.json();};
const directions={left:[-1,0,0],right:[1,0,0],front:[0,0,-1],back:[0,0,1]};
const ailmentIcons={down:'actbtn_combo_ic_down',poison:'actbtn_combo_ic_poison',aerial:'actbtn_combo_ic_air'};
const uiAtlasUrl='/gtlibrary/gtatlas/assets/MainUiS3.json';
const deathFxUrl='/gtlibrary/gtfx/assets/characters/colo-presentation.json';
const commonFxUrl='/gtlibrary/gtfx/assets/characters/common.json';
const screenMeshes=new Set(['3414901408825956159','4540537340414957798','1207365164630506274','7852761577037033393']);
const screenBackdropNodes=new Set(['6495054159297756570']);
const screenEdgeNodes=new Map([['851071774113496926','bottom'],['3757361085975601606','top']]);
const maxCanvasPixels=2500000;
const textureLoadOptions={loadImage:url=>GTResources.image(url),textureConcurrency:6};
let sharedBuffs;
export async function loadResources(heroes,progress,resources){
 const missing=heroes.filter(hero=>!resources.has(hero.key));
 if(missing.length)progress('读取阵容原生战斗数据…');
 await Promise.all(missing.map(async h=>{
  const source=await get(`/gtlibrary/gtfx/assets/native-characters/${h.key}.json`);
  const native=completeCombatPlans(h.key,source);
  if(!native.buffs)native.buffs=await (sharedBuffs??=get('/gtlibrary/gtfx/assets/native-source/buffs.json').catch(error=>{sharedBuffs=null;throw error;}));
  const resource={native,hero:h};
  let pending;
  resource.loadActions=()=>pending??=Promise.all([
   get(`/gtlibrary/gtfx/assets/characters/${h.key}.json`),
   import('/gtlibrary/gtfx/action-modules.js'),
  ]).then(([index,{actionModules}])=>{
   resource.modules=(extra={})=>actionModules(h.key,index,{appearance:h.appearance??h.spec.Name,heroAppearance:h.spec.Name,weapon:h.profile.weaponByAppearance[h.spec.Name],profile:{...native.profile,defaultSkin:h.spec.Name,nativeStyle:h.battleStyle},direction:'right',targetPosition:[3,0,0],...extra},native,{[h.key]:native.plans});
   resource.index=index;
  }).catch(error=>{pending=null;throw error;});
  resources.set(h.key,resource);
 }));
}

export function loadActionResources(resources){
 return Promise.all(Array.from(new Set(resources),resource=>resource.loadActions()));
}

export class NativeView {
 constructor(host,hud,resources,progress,drawPortrait,mode='portrait'){Object.assign(this,{host,hud,resources,progress,drawPortrait,mode});this.actors=new Map();this.pools=new Map();this.presets=new Map();this.effects=new Set();this.characterCaches=new Map();this.screenScene=new THREE.Scene();this.screenCamera=new THREE.OrthographicCamera(-4.6,4.6,4.6,-4.6,.01,100);this.screenCamera.position.z=10;this.screenCamera.lookAt(0,0,0);this.screenCamera.userData.screenEffectFit='stretch';}
 get fullEffects(){return this.mode==='full';}
 async init(){
  const{runtime,doc}=await loadMapRuntime(this.host,'colosseum_arena',{onProgress:this.progress});this.map=runtime;this.doc=doc;runtime.videoBridge.manual();
  const{renderer,scene,camera}=runtime.videoBridge;Object.assign(this,{renderer,scene,camera});
  renderer.domElement.addEventListener('webglcontextlost',event=>{
   event.preventDefault();this.contextLost=true;
  });
  renderer.domElement.addEventListener('webglcontextrestored',()=>{
   this.contextLost=false;this.staticMapDirty=true;
  });
  const uiAtlas=await get(uiAtlasUrl);
  this.ailmentAtlas=uiAtlas;
  this.ailmentImage=await GTResources.image(new URL(uiAtlas.meta.image,new URL(uiAtlasUrl,location.href)).href);
  renderer.setClearColor(0x151923,1);
  const floor=doc.layers.find(l=>l.name==='floor').tiles;
  const marginX=(1-characterSize[0])/2,marginZ=(1-characterSize[2])/2;
  this.bounds={minX:Math.min(...floor.map(t=>t.x))-marginX,maxX:Math.max(...floor.map(t=>t.x))+marginX,
   minZ:Math.min(...floor.map(t=>t.z))-marginZ,maxZ:Math.max(...floor.map(t=>t.z))+marginZ,
   walls:readArenaWalls(doc.arrays),floorHeight:floor[0].y,partitionSize:doc.partitionSize};
  if(floor.some(tile=>tile.y!==floor[0].y))this.bounds.floorHeights=new Map(floor.map(({x,y,z})=>[`${x},${z}`,y]));
  const resize=()=>{
   const {clientWidth:width,clientHeight:height}=this.host;
   if(!width||!height)return;
   this.staticMapDirty=true;
   const aspect=width/height;
   const ratio=Math.min(devicePixelRatio,2,Math.sqrt(maxCanvasPixels/(width*height)));
   if(renderer.getPixelRatio()!==ratio)renderer.setPixelRatio(ratio);
   runtime.focusWorld([.5,0,0],Math.max(12.5,(this.bounds.maxX-this.bounds.minX)/aspect));
   this.screenCamera.left=-this.screenCamera.top*aspect;
   this.screenCamera.right=-this.screenCamera.left;
   this.screenCamera.updateProjectionMatrix();
  };
  this.resize=new ResizeObserver(resize);this.resize.observe(this.host);resize();
 }
 async loadPresets(){
  if(this.presets.size)return;
  const [{FxRuntime},{FxActionPlayer}]=await Promise.all([
   import('/gtlibrary/gtfx/core.js'),
   import('/gtlibrary/gtfx/action-player.js'),
  ]);
  this.FxRuntime=FxRuntime;
  this.FxActionPlayer=FxActionPlayer;
  const pools=[];
  try{
   for(const url of [deathFxUrl,commonFxUrl]){
    const index=await get(url);
    const effects=index.effects.filter(e=>e.preset==='FX_dead'||e.preset.startsWith('fx_goods_hit_'));
    const pool=new FxRuntime(this.renderer.domElement,{renderer:this.renderer,manageRenderer:false});
    pools.push(pool);
    await pool.load(index,p=>GTResources.url(p,new URL(url,location.href)),{effect:effects,...textureLoadOptions});
    for(const effect of effects)this.presets.set(effect.preset,{effect,pool});
   }
  }catch(error){
   for(const pool of pools)this.disposePool(pool);
   this.presets.clear();throw error;
  }
 }
 async loadPool(key){
  if(this.pools.has(key))return;
  const resource=this.resources.get(key),renderer=this.renderer;
  this.progress('加载 '+resource.hero.name+' 原生贴图…');
  const pool=new this.FxRuntime(renderer.domElement,{renderer,manageRenderer:false});
  const effects=resource.index.effects.filter(e=>!e.unavailable);
  const base=new URL('/gtlibrary/gtfx/assets/characters/'+key+'.json',location.href);
  try{await pool.load(resource.index,p=>GTResources.url(p,base),{effect:effects,...textureLoadOptions});}
  catch(error){this.disposePool(pool);throw error;}
  this.pools.set(key,pool);
 }
 rebindFormation(previous,units){
  const actors=new Map();
  for(const unit of units){
   const prior=previous.find(member=>member.team===unit.team&&member.key===unit.key);
   const actor=this.actors.get(prior.id);
   const shield=unit.stats.shieldItem?.icon??'';
   if(actor.player&&actor.player.shield!==shield)actor.player.setShield(shield);
   const style=battleStyleFor(unit);
   actor.walk=style?.CustomWalk||unit.hero.profile.weaponType+'_walk';
   actor.damaged=style?.CustomDamaged||'damaged';
   bindUnitHud(actor.label,unit);
   actors.set(unit.id,actor);
  }
  this.actors=actors;
 }
 clearActors(){
  for(const e of this.effects){e.fx.clear();e.root.removeFromParent();}this.effects.clear();
  for(const actor of this.actors.values()){
   if(actor.player){
    // The view owns shared skeleton and item data. Each player owns its meshes and pose.
    actor.player.cache=new Map();actor.player.items=null;
    actor.player.dispose();
   }
   actor.root?.removeFromParent();actor.label.remove();
  }
  this.actors.clear();
 }
 disposePool(pool){
  pool.clear();
  for(const asset of [...Object.values(pool.textures),...Object.values(pool.geometries),pool.quad,pool.grid.geometry,
   ...[pool.grid.material].flat()])asset.dispose();
 }
 releaseEffects(keep){
  for(const [key,pool] of this.pools){
   if(keep?.has(key))continue;
   this.disposePool(pool);this.pools.delete(key);
  }
  if(!keep){
   for(const pool of new Set(Array.from(this.presets.values(),v=>v.pool)))this.disposePool(pool);
   this.presets.clear();
  }
 }
 releaseCharacters(keep){
  for(const [key,cache] of this.characterCaches){
   if(keep?.has(key))continue;
   for(const value of cache.values())value.then(decoded=>decoded.dispose(),()=>{});
   this.characterCaches.delete(key);
  }
  if(!keep&&this.equipmentItems){
   this.equipmentItems.then(items=>items.texture.dispose(),()=>{});
   this.equipmentItems=null;
  }
 }
 async setGraphics(mode,units){
  if(mode===this.mode)return;
  this.mode=mode;
  await this.reset(units);
 }
 async reset(units){
  this.clearActors();
  const keys=new Set(units.map(u=>u.key));
  this.releaseCharacters(this.mode==='portrait'?null:keys);
  this.releaseEffects(this.fullEffects?keys:null);
  if(this.fullEffects){
   this.progress('读取阵容原生特效图集…');
   await loadActionResources(units.map(u=>u.resource));
   await this.loadPresets();
   for(const key of keys)await this.loadPool(key);
  }
  this.map.setEnvironment(this.fullEffects);
  this.staticMapDirty=true;
  this.renderer.setClearColor(0x151923,1);
  const characterPlayer=this.mode==='portrait'?null:await import('/gtlibrary/gtfx/character-player.js');
  for(const u of units){
   const label=createUnitHud(u);this.hud.append(label);
   const style=battleStyleFor(u),walk=style?.CustomWalk||u.hero.profile.weaponType+'_walk';
   const actor={label,walk,damaged:style?.CustomDamaged||'damaged',actionToken:null};
   this.actors.set(u.id,actor);
   if(!characterPlayer){
    const portrait=document.createElement('canvas');
    portrait.width=portrait.height=80;portrait.className='unit-portrait';portrait.setAttribute('aria-hidden','true');
    label.append(portrait);
    await this.drawPortrait(portrait,u.hero);
    continue;
   }
   const pool=this.pools.get(u.hero.key),root=new THREE.Group();this.scene.add(root);
   const rt={scene:root,camera:this.camera,renderer:this.renderer,screenScene:this.screenScene,screenCamera:this.screenCamera,index:pool?.index??u.resource.index,textures:pool?.textures,geometries:pool?.geometries,cameraConfig:pool?.cameraConfig,seed:20261130,topView:false,group:new THREE.Group()};root.add(rt.group);
   const player=new characterPlayer.FxCharacterPlayer(rt);rt.characterPlayer=player;
   if(!this.characterCaches.has(u.key))this.characterCaches.set(u.key,new Map());
   player.cache=this.characterCaches.get(u.key);
   if(this.equipmentItems)player.items=this.equipmentItems;
   Object.assign(actor,{root,rt,player});
   const h=u.hero,profile={...h.profile,defaultSkin:h.spec.Name};
   await player.load(h.appearance??h.spec.Name,u.facing,h.spec.Name,profile,h.profile.weaponByAppearance[h.spec.Name],u.stats.shieldItem?.icon);
   this.equipmentItems??=player.items;
   const views={actor:{end:1,directionPath:[{time:0,position:[1,0,0]},{time:.2,position:[-1,0,0]},{time:.4,position:[0,0,1]},{time:.6,position:[0,0,-1]}]},tracks:[],duration:1};await player.prepareDirectionViews(views);
   player.active=true;player.moduleMode=true;player.options={showTarget:false};player.group.visible=true;player.module={actor:{end:1,clips:[]},tracks:[]};
  }
 }
 playPreset(u,preset,start,sourceUnit){
  if(!this.fullEffects)return;
  const a=this.actors.get(u.id);
  const source=sourceUnit?{pool:this.pools.get(sourceUnit.key),effect:sourceUnit.resource.index.effects.find(e=>e.preset===preset&&!e.unavailable)}:this.presets.get(preset);
  if(!a||!source?.pool||!source.effect)return;
  const {pool,effect}=source,duration=effect.duration;
  const root=new THREE.Group();root.position.set(u.position[0],0,-u.position[2]);this.scene.add(root);
  const runtime={...a.rt,scene:root,index:pool.index,textures:pool.textures,geometries:pool.geometries,cameraConfig:pool.cameraConfig};
  const fx=new this.FxActionPlayer(runtime);
  const link={delay:0,fxEnd:duration,graphPosition:[0,0,0]};
  let follow;
  if(sourceUnit){
   link.graphPosition[1]=characterSize[1]/2;
   link.graphFollow=true;
   link.graphOwnerAtBirth=[0,0,0];
   link.graphPath=[{time:0,position:[0,0,0]}];
   follow={unit:u,origin:u.position.slice(),path:link.graphPath};
  }
  fx.load({id:preset,duration,tracks:[{at:0,effect,link}]},{showTarget:false});
  this.effects.add({root,fx,start,duration,follow});
 }
 actionPose(actor,u,module,options){
  actor.origin=u.action.origin.slice();actor.actionToken=u.action.token;
  const native={...module.actor,directionPath:module.actor.directionPath??[{time:0,position:directions[options.direction]}]};
  if(u.action.runtimeGraphMove)native.graphPath=[];
  actor.visualModule={...module,actor:this.fullEffects?native:{...native,mirages:[]},tracks:this.fullEffects?module.tracks:[]};
  const p=actor.player;
  p.direction=options.direction;p.active=true;p.moduleMode=true;p.options={...options,showTarget:false};p.module=actor.visualModule;
  if(this.fullEffects)p.prepareBoneTracks(p.module);
 }
 drawAilmentIcon(label,ailment,time,scale){
  const canvas=label.querySelector('.ailment-icon');
  canvas.hidden=!ailment;
  if(!ailment)return;
  const cssSize=72*.0070422534*1.5*scale;
  canvas.style.width=cssSize+'px';
  const context=canvas.getContext('2d');
  context.clearRect(0,0,72,72);
  function draw(image,frame,multiplier){
   const {x,y,w,h}=frame.frame,width=w*multiplier,height=h*multiplier;
   context.drawImage(image,x,y,w,h,36-width/2,36-height/2,width,height);
  }
  const frames=this.ailmentAtlas.frames,image=this.ailmentImage;
  draw(image,frames.circle_40px_00,1.2499);
  context.save();
  const progress=Math.max(0,Math.min(1,(ailment.until-time)/(ailment.until-ailment.at)));
  context.beginPath();context.moveTo(36,36);context.arc(36,36,36,-Math.PI/2,-Math.PI/2+2*Math.PI*progress);context.clip();
  draw(image,frames.combo_skill_frame_circle,.8148);
  context.restore();
  draw(image,frames[ailmentIcons[ailment.kind]],.45);
 }
 play(u,module,options){
  const actor=this.actors.get(u.id);if(!actor?.player)return;
  if(options.chargePhase==='release')this.cancelAction({token:u.action.token,time:u.action.start});
  this.actionPose(actor,u,module,options);
  if(!this.fullEffects||!module.tracks.length)return;
  module=actor.visualModule;
  const p=actor.player;
  const fxRoot=new THREE.Group();fxRoot.position.set(actor.origin[0],0,-actor.origin[2]);this.scene.add(fxRoot);
  const fxPlayer=Object.assign(Object.create(p),{direction:options.direction}),fxRuntime={...actor.rt,scene:fxRoot,characterPlayer:fxPlayer};
  const fx=new this.FxActionPlayer(fxRuntime),path=[{time:0,position:[0,0,0]}];
  let followsOwner=false;
  const tracks=module.tracks.map(track=>{
   if(!track.link.graphFollow||track.link.screen||track.link.motionPath||!track.link.graphPosition)return track;
   followsOwner=true;
   return {...track,link:{...track.link,graphPath:path}};
  });
  fx.load(followsOwner?{...module,tracks}:module,{...options,showTarget:false});
  const follow=followsOwner?{unit:u,path,origin:actor.origin}:null;
  this.effects.add({root:fxRoot,fx,start:u.action.start,duration:module.duration,follow,token:u.action.token});
 }
 playProjectileEffects(u,origin,start,options,tracks,flight){
  const actor=this.actors.get(u.id);
  if(!actor?.player||!tracks.length||!this.fullEffects)return;
  const root=new THREE.Group();root.position.set(origin[0],origin[1],-origin[2]);this.scene.add(root);
  const characterPlayer=Object.assign(Object.create(actor.player),{direction:options.direction});
  const fx=new this.FxActionPlayer({...actor.rt,scene:root,characterPlayer});
  fx.load({tracks},{...options,showTarget:false});
  const duration=Math.max(...tracks.map(track=>track.at+track.link.fxEnd));
  this.effects.add({root,fx,start,duration,flight});
 }
 cancelAction({token,time}){
  for(const effect of this.effects){
   if(effect.token!==token)continue;
   const elapsed=time-effect.start;
   effect.duration=elapsed;
   for(const {track} of effect.fx.entries){
    const {link}=track,delay=link.delay||0,begin=track.at+delay;
    const end=link.fxEnd??delay+track.effect.duration;
    if(begin>=elapsed||link.graphFollow&&!link.motionPath)link.fxEnd=Math.min(end,elapsed-track.at);
    effect.duration=Math.max(effect.duration,track.at+(link.fxEnd??end));
   }
  }
 }
 fitScreenMeshes(fx){
  for(const {sim,track} of fx.entries){
   if(!track.link.screen||!sim.group.visible)continue;
   for(const {mesh,s} of [...sim.statics,...sim.particles]){
    // Full-frame flame, rock and background layers use the canvas bounds.
    const sourceMesh=s.mesh??s.renderer?.mesh;
    const edge=screenEdgeNodes.get(s.node);
    if(!mesh.visible||(!edge&&!screenMeshes.has(sourceMesh?.split('_').at(-1))&&!screenBackdropNodes.has(s.node)))continue;
    if(!mesh.geometry.boundingBox)mesh.geometry.computeBoundingBox();
    const material=Array.isArray(mesh.material)?mesh.material[0]:mesh.material;
    const {x,y}=material.uniforms.spriteSize.value;
    const spriteMatrix=new THREE.Matrix4().makeScale(x,y,1);
    spriteMatrix.setPosition(material.uniforms.particlePivot.value);
    const projected=mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrix.clone().multiply(spriteMatrix));
    const fit=screenMeshCoverage(projected,this.screenCamera,edge);
    const adjustment=new THREE.Matrix4().makeScale(fit.x.scale,fit.y.scale,1);
    adjustment.setPosition(fit.x.offset,fit.y.offset,0);
    mesh.matrix.premultiply(adjustment);
    mesh.matrixWorldNeedsUpdate=true;
   }
  }
 }
 render(game,visualTime=game.time){
  if(this.contextLost)return;
  for(const u of game.units){
   const a=this.actors.get(u.id);if(!a)continue;
   const p=a.player;
   const hidden=u.hp<=0||game.state==='finished'&&visualTime-game.time>=resultDelay;
   a.label.hidden=hidden;
   if(!p){
    if(!hidden)this.renderHud(a.label,u,game.time,visualTime,u.position);
    continue;
   }
   const pose=battlePose(u,game,visualTime,a.damaged);
   if(u.death&&!a.deathFxPlayed){
    const deathFxAt=u.death.at+deathHold;
    if(visualTime>=deathFxAt){
     a.deathFxPlayed=true;
     this.playPreset(u,'FX_dead',deathFxAt);
    }
   }
   a.root.visible=!pose?.hidden;
   a.root.scale.setScalar(1+(pose?.height||0)/10);
   if(pose?.hidden)continue;
   if(pose){
    const facing=pose.facing||u.facing,view=facing==='left'||facing==='right'?'side':facing;
    const skeleton=p.directionViews.contexts.get(view).skeleton;
    const has=name=>skeleton.data.findAnimation(name+'_'+view)||skeleton.data.findAnimation(name);
    const name=pose.fallback&&!has(pose.name)?pose.fallback:pose.name;
    const clips=[{name,start:0,track:'Base',loop:pose.loop||false,speed:1}];
    if(pose.emotion)clips.push({name:'[emo]'+pose.emotion,start:0,track:'Emotion',loop:false,speed:1});
    a.root.position.set(u.position[0],pose.height||0,-u.position[2]);
    p.direction=facing;
    p.module={actor:{end:Infinity,clips,graphPath:[{time:0,position:[0,0,0]}],directionPath:[{time:0,position:directions[facing]}]},tracks:[]};
    p.afterSample(pose.time);
   }else if(u.action){
    const {start,motion,kind,controlsMovement,runtimeGraphMove}=u.action,t=visualTime-start;
    if(a.actionToken!==u.action.token)this.actionPose(a,u,u.action.module,{direction:u.facing});
    const module=a.visualModule;
    if(runtimeGraphMove)a.root.position.set(u.position[0],u.position[1],-u.position[2]);
    else a.root.position.set(a.origin[0]+motion[0],0,-(a.origin[2]+motion[2]));
    p.module=module;
    const actor=module.actor;
    if(u.moving&&kind==='basic'&&!controlsMovement&&u.hero.ai?.IsMovingAttack&&actor.graphPath&&
       !actor.clips.some(clip=>clip.track==='Base'&&t>=clip.start&&t<(clip.end??actor.end))){
     const walk={name:a.walk,start:-start,track:'Base',loop:true,speed:1};
     p.module={...module,actor:{...actor,clips:[...actor.clips,walk]}};
    }
    p.afterSample(t);
   }else{
    a.visualModule=null;a.actionToken=null;
    a.root.position.set(u.position[0],0,-u.position[2]);p.direction=u.facing;
    const movement=u.moving?a.walk:u.hero.profile.idleAnimation;
    const direction=directions[u.facing];
    p.module={actor:{end:1e9,clips:[{name:movement,start:0,loop:true,speed:1}],directionPath:[{time:0,position:direction}]},tracks:[]};p.afterSample(visualTime);
   }
   if(hidden)continue;
   const {x,y,z}=a.root.position;
   this.renderHud(a.label,u,game.time,visualTime,[x,y,-z]);
  }
  for(const e of this.effects){
   const elapsed=visualTime-e.start;
   if(elapsed>=(e.flight?.until??e.duration)){e.fx.clear();e.root.removeFromParent();this.effects.delete(e);continue;}
   if(e.follow){
    const {unit,path,origin}=e.follow;
    const height=this.actors.get(unit.id)?.root.position.y??0;
    const point={time:elapsed,position:[unit.position[0]-origin[0],height,unit.position[2]-origin[2]]};
    if(elapsed>path.at(-1).time)path.push(point);
    else if(elapsed===path.at(-1).time)path[path.length-1]=point;
   }
   e.fx.sample(elapsed);this.fitScreenMeshes(e.fx);
  }
  if(this.fullEffects)this.map.videoBridge.render(visualTime,visualTime);
  else if(this.mode!=='portrait'||this.staticMapDirty){
   this.renderer.render(this.scene,this.camera);
   this.staticMapDirty=false;
  }
  if(this.screenScene.children.length){const{renderer}=this;const old=renderer.autoClear;renderer.autoClear=false;try{renderer.clearDepth();renderer.render(this.screenScene,this.screenCamera);}finally{renderer.autoClear=old;}}
 }
 renderHud(label,u,time,visualTime,position){
  const [x,y,z]=position;
  const feet=this.map.projectWorld(position),upper=this.map.projectWorld([x,1.5+y,z]);
  const scale=Math.abs(this.map.projectWorld([x+1,y,z]).x-feet.x);
  updateUnitHud(label,u,time,feet,upper,scale);
  const ailment=u.ailment?.until>visualTime?u.ailment:null;
  this.drawAilmentIcon(label,ailment,visualTime,scale);
  const state=label.querySelector('.unit-state'),text=ailment?({down:'击倒',poison:'重伤',aerial:'击飞'}[ailment.kind]):({role:'角色技能',cwp:'专武技能',support:'连锁技能'}[u.action?.kind]??'');
  if(state.textContent!==text)state.textContent=text;
 }
 worldAt(event){const r=this.renderer.domElement.getBoundingClientRect(),ray=new THREE.Raycaster();ray.setFromCamera(new THREE.Vector2((event.clientX-r.left)/r.width*2-1,1-(event.clientY-r.top)/r.height*2),this.camera);const p=new THREE.Vector3();return ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0,1,0),0),p)?[p.x,0,-p.z]:null;}
}
