// One committed draw per confirmation. The presentation only reads the receipt.
Object.assign(THEATRE.sprites,NATIVE.sprites);
$('#skip').insertAdjacentHTML('beforeend',ico('ic_arrow_00',17));
const overlay=$('#overlay'),world=$('#world');
let stage,run,index,phase='',epoch=0,started=0,isPreview=false,spoken=0,signTimer;
let clockTasks=[],rate=1,taps=0,skipping=false,outer,waiting='',lastInput=0;
const current=()=>run.items[index];
const now=()=>performance.now();
const elapsed=()=>Math.max(0,(now()-started)*rate/1000);
const protectedBox=item=>item?.tier===2&&!item.converted;
function enter(phaseName,keep=false){
  epoch++;phase=phaseName;started=now();rate=1;taps=0;waiting='';clockTasks=[];
  if(!keep||phaseName!=='sign')clearTimeout(signTimer);
  if(!keep)overlay.innerHTML='';
  cinema.className=phase;
  if(phaseName!=='change'){
    cinema.style.removeProperty('background-color');
    cinema.style.removeProperty('--dark');
  }
  if(voice){voice.pause();playing.delete(voice);voice=null}
}
// Run cues on the same clock as the animation. A fast tap changes remaining time only.
function later(ms,callback){
  const token=epoch;
  clockTasks.push({at:ms/1000,callback});
  clockTasks.sort((a,b)=>a.at-b.at);
  if(clockTasks.length!==1)return;
  function dispatchCues(){
    if(epoch!==token)return;
    while(waiting!=='narration'&&clockTasks.length&&clockTasks[0].at<=elapsed()){
      clockTasks.shift().callback();
      if(token!==epoch)return;
    }
    if(clockTasks.length)requestAnimationFrame(dispatchCues);
  }
  requestAnimationFrame(dispatchCues);
}
function accelerate(){
  if(rate===3)return;
  started=now()-elapsed()*1000/3;rate=3;
}
function prepareTheatre(receipt,random=Math.random){
  // Presentation randomness is independent of the committed rewards.
  const items=receipt.items.map(x=>{
    let pack='abc'[x.tier];
    if(x.weapon)pack=x.tier===2&&x.rarity===4&&random()<.75?'w_d':'w_'+pack;
    return {...x,pack};
  });
  const best=Math.max(...items.map(x=>x.tier));
  // Gacha prefab DroneBoxRandomValue = .15. The initial downgrade is a separate roll.
  const after=best===2&&random()<.15?1:best;
  const before=after===2&&random()<.15?Math.floor(random()*2):after;
  outer={before,after};
  return {...receipt,items};
}
function particles(n=28){
  return '<div class="sparks full">'+Array.from({length:n},()=>`<i style="left:${Math.random()*100}%;top:${Math.random()*100}%;animation-delay:-${Math.random()*3}s;scale:${.4+Math.random()}"></i>`).join('')+'</div>';
}
let drone,drum,cheers,wind;
function stopAudio(a){
  if(a){a.pause();playing.delete(a)}
}
function playActor(selector,id,pose='idle'){
  const box=$(selector);if(!box)return;
  const c=document.createElement('canvas');c.width=c.height=224;box.prepend(c);
  animateArt(c,id,false,pose);
}
function insertCover(v){
  if(!stage)return;
  const bg=portraitBackground(v);
  overlay.insertAdjacentHTML('beforeend',`<div class="foldout"><canvas width="804" height="1020"></canvas></div>`);
  const cover=$('.foldout');
  loadPicture(bg,src=>cover.style.backgroundImage='url("'+src+'")');
  const c=cover.querySelector('canvas');c.packagePortrait=true;animateArt(c,portraitId(v));
}
function insertBoxHero(v){
  overlay.insertAdjacentHTML('beforeend','<div class="boxHero"><canvas width="349" height="457"></canvas></div>');
  const c=$('.boxHero canvas');
  c.packageActor=true;
  animateArt(c,100000+v.id,false,'success');
}
function play3d(part,duration,done){
  const keep=part==='withdraw'||(part==='sign'&&$('#pad'))||(part==='drop'&&$('#pad'));
  enter(part,!!keep);
  const token=epoch,events=NATIVE.events;
  if(part==='door'){
    const cues=events.gatcha_main_1;
    later(cues.gatcha_door_open*1000,()=>fx('door_open'));
    later(cues.gatcha_drone_start*1000,()=>drone=fx('02_gatcha_drone_01',.39));
    later(640,()=>overlay.innerHTML='<div class="glare"></div>');
    if(!state.skipSign)later(cues.OpenSignBox*1000,signature);
  }
  if(part==='sign'){
    if(!drone)drone=fx('02_gatcha_drone_01',.32);
    if(!$('#pad'))signature();
  }
  if(part==='drop'){
    if($('#pad'))later(250,()=>overlay.replaceChildren());
    later(events.gatcha_main_2.gatcha_drop_box*1000,()=>{fx('box');cinema.classList.add('shake')});
    later(events.gatcha_main_2.gatcha_drone_end*1000,()=>stopAudio(drone));
  }
  if(part==='change'){
    const cue=events.gatcha_main_box_change;
    later(cue.ChangeSound*1000,()=>fx('box_renew'));
    later(cue.BoxChange*1000,()=>{fx('explosion')});
  }
  if(part==='open'){
    stopAudio(drone);
    later(410,()=>overlay.innerHTML='<div class="flaring"></div>'+particles());
  }
  if(part==='end')fx('box_remove');

  if(part==='pack'){
    const item=current(),v=get(item.id),special=protectedBox(item);
    const cue=events[packageMotion(item)];
    if(v.art)readMotion(portraitId(v)).catch(()=>{});
    if(!item.weapon&&!item.converted)readMotion(v.id+100000).catch(()=>{});
    later(cue.pop_box*1000,()=>fx('pop_box'));
    later(cue.pop_box_finish*1000,()=>{
      fx(item.tier===2?'open_legendary':item.tier===1?'open_rare':'open_normal');
      overlay.insertAdjacentHTML('afterbegin',particles(14)+'<div class="packFlash"></div>');
    });
    later((special?NATIVE.timings.root:NATIVE.timings.normal).resultDelay*1000/60,()=>{
      if(!special){
        rankBoard(v);
        if(!item.weapon&&item.tier===1){
          overlay.insertAdjacentHTML('afterbegin','<canvas class="storyArt" width="740" height="720"></canvas>');
          animateArt($('.storyArt'),portraitId(v),false,'entrance');
        }
      }
      else{
        overlay.insertAdjacentHTML('afterbegin','<div class="whiteGlow"></div>');
        const fade=STAGE[item.weapon?'gear':'hero'].main.keys.find(([p,k])=>p==='fx/bg2'&&k==='212_304273561')[2][0];
        const curtain=document.createElement('div');
        curtain.className='stageFade';overlay.append(curtain);
        function flash(){
          if(epoch!==token)return;
          curtain.style.opacity=sceneMath.sample(fade,elapsed()-NATIVE.timings.root.resultDelay/60);
          requestAnimationFrame(flash);
        }
        flash();
      }
    });
    if(item.converted){
      if(item.tier===2)later(800,()=>insertCover(v));
      later(920,()=>overlay.insertAdjacentHTML('beforeend',`<div class="convertedPack row">${ico(v.icon,56)} ${v.name}　➜　${ico('crystal',44)} × ${item.converted}</div>`));
    }else if(!special){
      later(840,()=>{
        overlay.insertAdjacentHTML('beforeend',`<div class="packIcon t${item.tier}${item.weapon?' equip':''}"><div class="packActor"><span>${ico(v.icon,130)}</span></div></div>`);
        if(!item.weapon)playActor('.packActor',100000+v.id,'success');
      });
    }
  }
  animatePackage(part,duration,done);
}
function animatePackage(part,duration,done,offset=0){
  const token=epoch,renew=part==='change'?prepareRenewal():null;
  function tick(t){
    if(epoch!==token)return;
    const time=offset+elapsed();
    if(stage){
      try{
        const position=stage.frame({part,time,items:run.items,index,outer,noSign:state.skipSign});
        if(renew)renew(time,position);
        const actor=$('.packIcon'),boxHero=$('.boxHero'),fold=$('.foldout');
        if(position&&(actor||boxHero||fold)){
          const {x,y,scale,angle}=position;
          if(actor)actor.style.cssText=`left:${x}px;top:${y}px;transform:translate(-50%,-50%) rotate(${angle}rad) scale(${scale})`;
          if(fold&&position.cover)fold.style.transform=position.cover;
          if(boxHero&&position.window)boxHero.style.transform=position.window;
        }
      }catch(e){console.warn(e);stage=null;world.hidden=true}
    }
    if(!stage&&renew)renew(time);
    if(!stage&&!$('.theatreFallback')&&!$('.packIcon')){
      const showItem=part==='pack'&&!protectedBox(current());
      overlay.insertAdjacentHTML('afterbegin',`<div class="theatreFallback">${showItem?slot(current().id,205):'<img src="'+LOBBY.daily_summon_pass_02+'">'}</div>`);
    }
    if(time>=duration&&done){done();if(epoch!==token)return;done=null}
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
}
function startShow(receipt,previewOnly=false){
  $('#toast').className='';drone=null;
  run=prepareTheatre(receipt);skipping=false;index=0;isPreview=previewOnly;stopSounds();
  shop.hidden=results.hidden=true;cinema.hidden=false;world.hidden=false;
  shop.querySelector('video')?.pause();
  results.innerHTML='';
  enter('loading');fx('01_button_gatcha_01');
  const token=epoch;
  if(stage===undefined){
    try{stage=createTheatre(world)}catch(e){console.warn(e);stage=null}
  }
  Promise.resolve(stage?.ready).catch(()=>stage=null).then(()=>{
    if(epoch!==token)return;
    if(!stage)world.hidden=true;
    play3d('door',THEATRE.tracks['1'].t*(state.skipSign?.9268:.9962),arrive);
  });
}
function arrive(){if(state.skipSign)drop();else play3d('sign',Infinity)}
function drop(){
  const change=outer.before!==outer.after;
  const exit=change?1:state.skipSign?.8352:.8256;
  play3d('drop',THEATRE.tracks['2'].t*exit,()=>{
    stopAudio(drone);
    if(change)play3d('change',THEATRE.tracks.box_change.t,openBox);
    else openBox();
  });
}
function openBox(){play3d('open',THEATRE.tracks.box_open.t,nextPack)}
function stageCut(weapon){
  const {main}=STAGE[weapon?'gear':'hero'];
  return main.keys.find(([path])=>path==='stage')[2][0].find(key=>key[4]===1)[0];
}
function nextPack(){
  if(index>=run.items.length){play3d('end',THEATRE.tracks.end.t,finish);return}
  const item=current(),duration=THEATRE.tracks[packageMotion(item)].t;
  const cut=NATIVE.timings.root.resultDelay/60+stageCut(item.weapon);
  play3d('pack',protectedBox(item)?cut:duration,reveal);
}
function signature(){
  fx('sign_panel');
  overlay.innerHTML=`<div class="signboard"><div class="signRim"></div><div class="signTitle">此处签收：</div><canvas id="pad" width="880" height="212"></canvas></div>`;
  const pad=$('#pad'),ctx=pad.getContext('2d');
  let active=null;
  const at=e=>{const r=pad.getBoundingClientRect();return [(e.clientX-r.left)*pad.width/r.width,(e.clientY-r.top)*pad.height/r.height]};
  pad.onpointerdown=e=>{
    if(active!==null)return;
    clearTimeout(signTimer);active=e.pointerId;$('.signboard').classList.add('writing');pad.setPointerCapture(active);
    const [x,y]=at(e);
    ctx.lineCap=ctx.lineJoin='round';ctx.strokeStyle='#fff8db';ctx.lineWidth=5.5;
    ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x+.2,y+.2);ctx.stroke();fx('sign',.32);
  };
  pad.onpointermove=e=>{
    if(e.pointerId!==active)return;
    ctx.lineTo(...at(e));ctx.stroke();
  };
  pad.onpointerup=e=>{
    if(e.pointerId!==active)return;
    active=null;
    const signed=()=>{
      if(phase==='door'){signTimer=setTimeout(signed,32);return}
      if(phase==='sign'){fx('point');drop()}
    };
    signTimer=setTimeout(signed,120);
  };
  pad.onpointercancel=()=>{active=null};
}
function textLine(v){
  if(voice){voice.pause();playing.delete(voice)}
  const [line,audio]=v.speech[spoken];
  $('#speech').textContent=line;
  voice=sound(audio,.84);
}
function award(v){
  enter('award');
  const cue=NATIVE.events.result_character_epic;
  // The nomination scene has five positions. Use the other selected targets when available.
  const others=[...new Set([...targets().filter(id=>get(id)?.rank===2),...pools[0][2].filter(eligibleEntry).map(x=>x.id)])].filter(id=>id!==v.id);
  const ids=Array.from({length:4},()=>others.splice(uniform(others.length),1)[0]);
  ids.splice(uniform(5),0,v.id);
  mountStage(v,ids);
  later(cue.result_costume_award_start*1000,()=>fx('award_start'));
  later(cue.result_drum_roll_start*1000,()=>drum=sound(GT.sfx['01_gatcha_drum_roll_01'],.46,true));
  later(cue.result_drum_roll_end*1000,()=>{stopAudio(drum);fx('spotlight')});
  later(cue.result_trumpet*1000,()=>fx('trumpet'));
  later(cue.result_costume_acclamation*1000,()=>cheers=fx('02_gatcha_costume_acclamation_01',.38));
  later(cue.result_point*1000,()=>fx('point'));
  later(cue.StartBestCharacter*1000,()=>{
    overlay.insertAdjacentHTML('beforeend','<div class="narrator">'+NATIVE.narrator+'</div>');
  });
  later(cue.PauseForNarration*1000,()=>{
    const bubble=$('.narrator');
    if(!bubble||elapsed()>cue.result_drum_roll_start)return;
    const pausedAt=now();
    waiting='narration';
    const token=epoch;
    const resume=()=>{
      if(token!==epoch||waiting!=='narration')return;
      started+=now()-pausedAt;
      waiting='';bubble.remove();
    };
    bubble.resume=resume;
    setTimeout(resume,1350);
  });
  later(cue.result_drum_roll_start*1000,()=>$('.narrator')?.remove());
  later(cue.ShowRankBoard*1000,()=>rankBoard(v));
  later(cue.StartSpeech*1000,()=>{
    spoken=0;
    if(v.speech?.length){
      overlay.insertAdjacentHTML('beforeend','<div id="speech"></div>');
      textLine(v);
    }
    awaitTap('winner');
  });
}
function weaponAward(v){
  enter('weaponAward');
  const cues=NATIVE.events.result_weapon_legendary;
  mountStage(v);
  later(cues.result_weapon_wind_start*1000,()=>wind=sound(NATIVE.sounds.wind,.41,true));
  later(cues.result_weapon_wind_end*1000,()=>stopAudio(wind));
  later(cues.result_trumpet*1000,()=>fx('trumpet'));
  later(cues.result_weapon_shine*1000,()=>{fx('02_gatcha_weapon_shine_01');fx('point')});
  later(cues.result_weapon_laugh*1000,()=>sound(NATIVE.sounds.laugh,.46));
  later(cues.ShowRankBoard*1000,()=>rankBoard(v));
  later(cues.duration*.8205*1000,()=>awaitTap('summit'));
}
function rankBoard(v){
  if($('.revealName'))return;
  const hero=!v.type;
  const detail=hero?v.title:v.owner?(get(v.owner)?.name||'')+' 专属装备':rankName(v)+'　Lv.20';
  const name=hero&&v.title?v.short:v.name;
  // GachaResultLabel has independent name and description lines. Rewards,
  // progress and NEW markers belong on the summary, outside the theatre.
  overlay.insertAdjacentHTML('beforeend',`<div class="revealName ${hero?'charLabel':'gearLabel'}">${stars(v,34)}
    <div class="small">${detail||''}</div><div class="summoned">${name}</div></div>`);
  for(const el of overlay.querySelectorAll('.revealName .small,.revealName .summoned')){
    if(el.scrollWidth>el.clientWidth){
      const px=parseFloat(getComputedStyle(el).fontSize);
      el.style.fontSize=Math.floor(px*el.clientWidth/el.scrollWidth)+'px';
    }
  }
}
function awaitTap(action){
  waiting=action;
  if(!$('.continue'))overlay.insertAdjacentHTML('beforeend','<div class="continue">点击继续　▼</div>');
}
function startAward(){
  const v=get(current().id);
  // The result animator starts at frame 136, while the 3D cover is still opening.
  const overlap=phase==='pack'?Math.max(0,Math.min(.1,elapsed()-NATIVE.timings.root.resultDelay/60-stageCut(v.type))):0;
  if(v.type)weaponAward(v);else award(v);
  started-=1000*(stageCut(v.type)+overlap);
}
function reveal(){
  const item=current();
  if(protectedBox(item)){startAward();return}
  // FastMoveTouch can queue a second tap, never carry it into the next package.
  if(taps>1){withdraw();return}
  rankBoard(get(item.id));
  awaitTap('close');
}
function withdraw(){
  if(skipping){skipToWhite(index+1);return}
  play3d('withdraw',THEATRE.tracks.content_end.t,()=>{index++;nextPack()});
}
function endAward(){
  const end=STAGE[current().weapon?'gear':'hero'].end;
  const fade=end.keys.find(([p,k])=>p==='fx/bg2'&&k==='212_304273561')[2][0];
  const cut=end.keys.find(([p])=>p==='stage')[2][0].at(-1)[0];
  enter('outro',true);
  stopAudio(drum);stopAudio(wind);stopAudio(cheers);
  overlay.insertAdjacentHTML('beforeend','<div class="stageFade full"></div>');
  const curtain=$('.stageFade'),token=epoch;
  function fadeOut(){
    if(epoch!==token)return;
    curtain.style.opacity=sceneMath.sample(fade,elapsed());
    requestAnimationFrame(fadeOut);
  }
  fadeOut();
  later(cut*1000,()=>showCard(end.t-cut,t=>sceneMath.sample(fade,t+cut)));
}
function showCard(duration=.4,opacity=t=>1-t/duration){
  stopAudio(drum);stopAudio(wind);stopAudio(cheers);enter('card');
  const item=current(),v=get(item.id),token=epoch;
  fx('open_legendary_new',.57);
  if(!item.weapon&&stage){
    insertCover(v);insertBoxHero(v);
  }else{
    overlay.innerHTML=`<div class="packIcon t2"><div class="packActor"><span>${ico(v.icon,168)}</span></div></div>`;
  }
  // The end clip switches back to the package camera at full white.
  animatePackage('pack',Infinity,null,THEATRE.tracks[packageMotion(item)].t);
  rankBoard(v);
  overlay.insertAdjacentHTML('beforeend','<div class="stageFade full"></div>');
  const curtain=$('.stageFade');
  function fadeIn(){
    if(token!==epoch)return;
    curtain.style.opacity=opacity(elapsed());
    if(elapsed()<duration)requestAnimationFrame(fadeIn);
    else{curtain.remove();awaitTap('close')}
  }
  fadeIn();
}
// Skip ordinary packages and converted heroes, but stop at each dedicated reveal.
function skipToWhite(from){
  const next=run.items.findIndex((v,i)=>i>=from&&protectedBox(v));
  if(next<0){finish();return}
  index=next;
  startAward();
}
function skipSequence(){
  if(cinema.hidden)return;
  if(isPreview){finish();return}
  if(phase==='outro'||phase==='card'){
    if(phase==='card'){skipping=true;skipToWhite(index+1)}
    return;
  }
  if(phase==='pack'&&protectedBox(current())){
    skipping=true;stopSounds();startAward();return;
  }
  if(phase==='award'||phase==='weaponAward'){
    skipping=true;stopSounds();showCard();return;
  }
  skipping=true;stopSounds();skipToWhite(phase==='withdraw'?index+1:index);
}
function advance(){
  const t=now();
  if(t-lastInput<95||cinema.hidden)return;
  lastInput=t;
  if(waiting==='narration'){$('.narrator')?.resume();return}
  if(waiting){
    const v=get(current().id);
    if(waiting==='winner'&&spoken+1<(v.speech?.length||0)){spoken++;textLine(v);return}
    if(waiting==='close')withdraw();else endAward();
    return;
  }
  if(phase==='pack'&&!protectedBox(current())){
    taps++;accelerate();
  }
}
function preview(v){
  if(!eligibleEntry(v))return;
  startShow({items:[{...presentation(v),fresh:true,converted:0}],kind:+!!v.type,mode:state.mode},true);
}
function finish(){
  if(cinema.hidden)return;
  enter('done');cinema.hidden=true;stopSounds();
  if(isPreview){render();music();choose(view==='range'?'range':'collection');return}
  results.hidden=false;fx('open_skip');music();
  const {items,mode,kind}=run,key=mode===2?'pick':'mile';
  const best=items.reduce((a,b)=>a.tier!==b.tier?(a.tier>b.tier?a:b):a.stars>=b.stars?a:b);
  const reward=kind?items.length*10:items.reduce((n,i)=>n+i.converted,0);
  const n=items.length;
  results.style.backgroundImage=`linear-gradient(#14142680,#15132696),url('${LOBBY['gacha_bg_blur.jpg']}')`;
  results.innerHTML=`<div class="resultPanel">
    <div class="resultTitle">召唤结果</div>
    <div class="prizes ${n===1?'single':''}">${items.map((x,i)=>act('best:'+i,`
      <span style="position:relative">${slot(x.id,n===1?160:91)}${x.fresh?'<span class="new">NEW</span>':''}</span>
      <span class="row small">${ico(x.converted?'crystal':key,23)} × ${x.converted||1}</span>`,'prize col',get(x.id).name)).join('')}</div>
    <div class="earned row">${amount(key,n)}${amount(kind?'metal':'crystal',reward)}</div>
    <div class="resultButtons row">${btn('back','确定')}${mode===3&&state.dash+n>30?'':btn('again:'+n,'再次召唤 '+n+' 次','yellow')}</div>
  </div><div id="best"></div>`;
  highlight(items.indexOf(best));
}
function giftLine(v){
  const gift=GT.gifts[v.id];
  return `<div class="small gold" style="margin-top:6px">初始装备　${ico(gift.icon,25)} Lv.1 ${gift.name}</div>`;
}
function highlight(i){
  const x=run.items[i],v=get(x.id);
  document.querySelectorAll('.prize').forEach((p,k)=>p.classList.toggle('current',k===i));
  $('#best').innerHTML=`<div class="bestArt">${v.art?'<canvas id="bestArt" width="780" height="720"></canvas>':''}<div class="iconArt">${ico(v.icon,245)}</div></div>
  <div class="bestName">${stars(v,34,false,true)}<div>${v.name}</div><div class="small muted">${v.type?'Lv.20　'+rankName(v)+'装备':v.element+'　'+v.role}</div>${x.gift?giftLine(v):''}</div>`;
  if(v.art)animateArt($('#bestArt'),portraitId(v));
}
