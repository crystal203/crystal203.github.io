const $=s=>document.querySelector(s);
const shop=$('#shop'),modal=$('#modal'),results=$('#results'),cinema=$('#cinema');
const num=n=>n.toLocaleString('en-US');
const icons={gem:'gem',paid:'gem',ticket:'ic_drone_controller',select:'ic_drone_controller_2',mile:'ic_spirit',pick:'ic_spirit_pick',crystal:'ic_mileage',metal:'ic_extract'};
const labels={gem:'钻石',paid:'付费钻石',ticket:'召唤寻呼机',select:'自选召唤寻呼机',mile:'心灵券',pick:'概率提升心灵券',crystal:'英雄水晶',metal:'魔法金属'};
function resize(){
  document.documentElement.style.setProperty('--zoom',Math.min(innerWidth/1280,innerHeight/720));
}
addEventListener('resize',resize);resize();
function ico(key,size=32){
  const css='width:'+size+'px;height:'+size+'px';
  if(!key)return '';
  if(key.startsWith('extra:'))return `<span class="ico" style="${css}"><img src="${GT.extra[key.slice(6)]}"></span>`;
  const box=GT.bank[key]||GT.bank['MainUiS3:'+(icons[key]||key)];
  if(!box)return '';
  const [sheet,x,y,w,h,r]=box,scale=size/Math.max(w,h);
  return `<span class="ico" style="${css}"><i style="width:${w}px;height:${h}px;background-image:var(--sheet-${sheet});background-position:-${x}px -${y}px;transform:translate(-50%,-50%) scale(${scale}) rotate(${r?-90:0}deg)"></i></span>`;
}
// CharacterRank scales the complete grid, including the transparent glow.
// The 90px results slot uses a half-scale 16px grid. The reveal uses a 20px grid.
function stars(v,s=22,compact=false,best=false){
  const gear=!!v.type,n=starsOf(v),color=['grey','blue','brown','yellow','green'][qualityOf(v)];
  const heroColor=v.collab?'collab':['bronze','silver','gold'][v.rank];
  const icon=gear?(v.rarity===4?'ic_rank_star_green_00':'ic_rank_item_'+color+'_00'):'herostar_'+heroColor+'_on';
  const scale=compact?s/90:Math.min(1,s/30);
  const pitch=(compact?(gear?9:8):best&&!gear?16:20)*scale;
  const size=(gear?(compact?21:34):(compact?22:44))*scale;
  const row=('<span class="starCell">'+ico(icon,size)+'</span>').repeat(n);
  return '<span class="starline '+(gear?'itemStars':'heroStars')+'" data-star="'+icon+'" style="--pitch:'+pitch+'px;--height:'+(compact?18:30)*scale+'px" title="'+rankName(v)+' · '+n+'星" aria-label="'+n+'星">'+row+'</span>';
}
function slot(id,s=78,flags=''){
  const v=get(id),color=v?(v.type?['#adbac8','#73baff','#cc7648','#ffcf43','#62e1a5'][v.rarity]:['#b7c5cf','#66aaff','#ffd558'][v.rank]):'';
  return `<span class="slot ${v?'':'empty'} ${flags}" style="--rank:${color};--size:${s}px">${v?`<span class="frame">${ico(v.pic||v.icon,s*(v.type?.74:1.03))}</span>${stars(v,Math.min(90,s),true)}${v.owner?'<span class="exclusive">'+ico('ic_slot_only_mark_00',Math.round(s*.24))+'</span>':''}`:'＋'}</span>`;
}
const act=(action,text,cls='',title='')=>`<button data-act="${action}" class="${cls}" title="${title}">${text}</button>`;
const btn=(action,text,color='')=>act(action,text,'btn '+color);
const amount=(key,n)=>`<span class="row">${ico(key,30)}<span class="num">${num(n)}</span></span>`;
const sprite=(key,cls='')=>`<img class="${cls}" src="${THEATRE.sprites[key]}" draggable="false">`;
let notice;
function toast(msg){
  $('#toast').textContent=msg;$('#toast').className='show';clearTimeout(notice);
  notice=setTimeout(()=>$('#toast').className='',2100);
}
let bgm,voice;
const playing=new Set();
function sound(file,volume=.55,loop=false){
  if(state.muted||!file)return;
  const sources=sourcesFor(LIB+'gtaudio/'+file),audio=new Audio(sources.shift());
  audio.volume=volume;audio.loop=loop;playing.add(audio);
  audio.onended=()=>playing.delete(audio);
  function play(){
    audio.play().catch(()=>{
      if(playing.has(audio)&&audio.error&&sources.length){
        audio.src=sources.shift();play();
      }else playing.delete(audio);
    });
  }
  play();
  return audio;
}
function fx(key,vol){return sound(GT.sfx['01_gatcha_'+key+'_01']||GT.sfx[key],vol)}
function stopSounds(){for(const a of playing)a.pause();playing.clear();bgm=null}
function music(){
  if(!bgm&&cinema.hidden&&!state.muted)bgm=sound(GT.sfx.bgm_lobby_gatcha,.19,true);
}
function popup(title,body,foot='',wide=false){
  modal.hidden=false;
  modal.innerHTML=`<div class="dialog ${wide?'wide':''}" role="dialog" aria-modal="true"><div class="modalTitle">${title}${act('close',ico('ic_x_00',24),'close','关闭')}</div><div class="body">${body}</div>${foot?'<div class="modalFoot row">'+foot+'</div>':''}</div>`;
}
function closeModal(){modal.hidden=true;modal.innerHTML=''}
function strip(title,text,cls=''){return `<div class="strip ${cls}"><div class="label">${title}</div>${text}</div>`}
function counter(){
  const now=new Date(Date.now()+28800000);
  const h=23-now.getUTCHours(),m=59-now.getUTCMinutes(),s=59-now.getUTCSeconds();
  return [h,m,s].map(n=>String(n).padStart(2,'0')).join(':');
}
function timeTick(){
  if(state.day!==day()&&cinema.hidden&&results.hidden){
    rollover();closeModal();render();toast('每日召唤已刷新，昨日概率提升心灵券已转为心灵券');
  }
  if($('#clock'))$('#clock').textContent=counter();
}
setInterval(timeTick,1000);
function summonCost(key,value,daily=false,used=false){
  return `<span class="amount" data-currency="${key}">${used?'今日已用':ico(key,33)+(daily?'<small>付费</small>':'')+'<strong class="num">'+num(value)+'</strong>'}</span>`;
}
function render(){
  shop.hidden=false;results.hidden=cinema.hidden=true;
  const {kind:k,mode:m}=state,hero=!k,subject=kinds[k],wish=m===1,pick=m===2,dash=m===3;
  const target=get(up()[k]),currency=pick?'pick':'mile',resource=k?'metal':'crystal';
  const name=modes[m],ids=targets();
  const base='2020_0316_basic_'+(k?'item':'hero')+'.mp4';
  const file=wish?'v3.00_20240530_selectable_'+(k?'weapon_h1o2':'hero_g1m2')+'.h265.mp4':base;
  const art=pick?target:dash?get(ids[state.dash%ids.length]):null;
  const media=!art?`<video autoplay muted loop playsinline><source src="${GT.media+file}">${wish?'<source src="'+GT.media+base+'">':''}</video>`:
    `<img class="backdrop">${k?'<div class="featureWeapon">'+ico(art.icon,348)+'</div>':'<canvas class="heroArt" width="1024" height="720"></canvas>'}`;
  const title=dash?'新手冲刺召唤':pick?'概率提升召唤':wish?'自选召唤':'活动召唤';
  let info='';
  if(dash){
    info=strip('新手冲刺奖励　'+state.dash+' / 30',`<div class="row">${[10,20,30].map(n=>act('claim:'+n,n+' 抽 · '+(state.claimed.includes(n)?'已领取':state.dash>=n?'领取':n===10?'寻呼机':n===20?'英雄':'专武'),'pill '+(state.dash>=n?'gold':''))).join('')}</div>`);
  }
  if(hero&&!(dash?state.dashWon:state.got))info+=strip('首次召唤保障',`再召唤 <span class="gold">${30-(dash?state.dash:state.initial)}</span> 次，必得 <span class="gold">三星英雄</span>！`,'pink');
  if(pick)info+=strip('概率提升　UP ↑',`<div class="row" style="justify-content:start">${slot(target.id,72)}<div>${target.name}<br><span class="small gold">${k?get(target.owner)?.name+' 专属装备':target.element+'属性　'+target.role}</span></div></div>`);
  if(k&&!state.gearGot)info+=strip('首次召唤保障',`再召唤 <span class="gold">${30-state.gearInitial}</span> 次，必得 <span class="gold">五星专属装备</span>！`,'pink');
  if(wish||dash)info+=strip(dash?'三星英雄召唤范围':subject+'心愿单',act(dash?'rates':'wish',Array.from({length:5},(_,i)=>slot(ids[i],70)).join(''),'row slots'),'wish');
  function summonButton(n,daily=false){
    const [key,value]=price(n,daily),used=daily&&state.daily[scope()];
    return `<button data-act="draw:${daily?'daily':n}" ${used||(dash&&state.dash+n>30)?'disabled':''}>${daily?'每日折扣':n===1?'召唤1次':'召唤10次'}${summonCost(key,value,daily,used)}</button>`;
  }
  const controls=act('history',ico('ic_history_00',23),'pill','召唤记录')+act('help',ico('ic_detail_01',22),'pill','召唤说明')+act('rates','召唤概率','pill wide')+act('collection','召唤图鉴','pill wide')+(wish?act('wish','设置心愿单','pill wide'):'');
  const notice=dash?'优先获得尚未持有的指定三星英雄':pick?(k?'当期专武 2%　其他专武 1%':'当期三星英雄召唤概率 2.75%'):wish?(k?'心愿专武每件 0.6%':'心愿三星英雄每名 0.55%'):'10连召唤必得至少 1 个'+(k?'四':'二')+'星及以上'+subject;
  shop.innerHTML=`<div class="heroarea">${media}</div><div class="fade"></div>
    <div class="header">${act('home',ico('btn_back_arrow_00',34),'square','返回默认召唤')}<div class="heading shadow">召唤</div>${act('help',ico('ic_question_00',25),'square','召唤帮助')}
    <div style="flex:1"></div>${['ticket','select','paid','gem'].map(key=>act('resources',ico(key,31)+(key==='paid'?'<small>付费</small>':'')+'<span class="num">'+num(state[key])+'</span><b>'+ico('ic_plus_00',14)+'</b>','balance',labels[key])).join('')}${act('mute',ico('ic_voice_00',27),'square'+(state.muted?' mutedSound':''),'音乐与音效')}${act('settings',ico('btn_option_00',31),'square','模拟设置')}</div>
    <div class="infoStack">${info}</div><div class="leftActions">${controls}</div>
    <div class="tabbar">${kinds.map((text,i)=>act('kind:'+i,text+'召唤',k===i?'active':'')).join('')}</div>
    <div class="panel">
      <div class="banner" style="background-image:url('${LOBBY[hero?'gacha_bg_hero_00':'gacha_bg_item_00']}')">
        <div class="artFallback">${pick?slot(target.id,100):''}</div>
        ${pick?'<div class="tag">◷ <span id="clock">'+counter()+'</span></div>':'<canvas id="bannerArt" width="260" height="228"></canvas>'}
        ${act('prev',ico('ic_arrow_gacha_00',58),'arrow left','上一个卡池')}${act('next',ico('ic_arrow_gacha_00',58),'arrow right','下一个卡池')}
        <div class="bannerTitle">${title}</div><div class="dots row">${modes.slice(0,k?3:4).map((text,i)=>act('mode:'+i,'',i===m?'selected':'',text)).join('')}</div>
      </div>
      <div class="headline">${pick?target.name+'　<span class="gold">UP!</span>':dash?'限定 30 次！':wish?'选择心仪的'+subject+'！':'召唤'+subject+'！'}</div>
      <div class="description gold">${notice}</div>
      <div class="note">${dash?'剩余召唤次数　'+(30-state.dash)+'/30':wish?'已选择　'+ids.length+' / 5':'每次召唤获得 1 张'+labels[currency]+(k?'及 10 个魔法金属':'')}</div>
      <div class="summons">${summonButton(1,true)+summonButton(1)+summonButton(10)}</div>
      <div class="foot">${[resource,currency].map(key=>act(key==='metal'?'store:metal':'help',amount(key,state[key])+'<span class="hintIcon">'+ico('ic_question_00',16)+'</span>','currency',labels[key])).join('')}${act('store','心灵券商店　'+ico('ic_arrow_00',17),'store')}</div>
    </div>`;
  if(art){
    const bg=loadPicture(portraitBackground(art,k?LOBBY.gacha_bg_item_00:LOBBY.gacha_bg_hero_00));
    bg.className='backdrop';shop.querySelector('.backdrop').replaceWith(bg);
  }
  if(!pick)animateArt($('#bannerArt'),wish?90001:dash?90002:90000,k===1);
  if(art&&!k)animateArt($('.heroArt'),portraitId(art));
  save();
}
let pending;
function confirmDraw(which){
  if(rollover())render();
  const n=which==='10'?10:1,[currency,cost]=price(n,which==='daily');
  if(state.mode===1&&targets().length!==5){choose('wish');return}
  const problem=canDraw(n,currency,cost);if(problem){toast(problem);return}
  const earned=state.mode===2?'pick':'mile';
  pending={n,currency,cost,day:day()};
  const compare=(key,change)=>`<div class="confirm row"><div class="col"><span class="small muted">当前持有${labels[key]}</span>${amount(key,state[key])}</div><em>➜</em><div class="col"><span class="small muted">召唤后${labels[key]}</span><span class="gold">${amount(key,state[key]+change)}</span></div></div>`;
  popup(kinds[state.kind]+'召唤',`<div class="prompt">消耗${labels[currency]}，进行 <span class="gold">${n} 次</span>${modes[state.mode]}？</div>${compare(currency,-cost)+compare(earned,n)}
    <label class="skipcheck"><input id="noSign" type="checkbox" ${state.skipSign?'checked':''}>跳过签名</label>`,btn('close','取消')+btn('confirm',amount(currency,cost),'yellow'));
}
function confirm(){
  if(!pending||!$('#noSign'))return;
  if(pending.day!==day()){closeModal();timeTick();return}
  state.skipSign=$('#noSign').checked;
  const {n,currency,cost}=pending;pending=null;closeModal();
  startShow(draw(n,currency,cost));
}
function rates(tab=0){
  const {kind:k,mode:m}=state;
  if(m===1&&targets().length!==5){
    popup('自选召唤概率','请先选择 5 个目标。'+(k?'心愿专武合计 3%，每件 0.6%。':'心愿英雄合计 2.75%，每名 0.55%。'),btn('wish','设置心愿单','yellow'));return;
  }
  const table=groups(tab===1,tab===2).filter(g=>g.weight>0);
  const total=table.reduce((n,g)=>n+g.weight,0);
  const rows=table.map(({weight,label,rows})=>{
    const size=rows.length,p=100*weight/total;
    const icon=k&&rows.some(x=>x.stars!==rows[0].stars)?'<b class="gold">4★ / 5★</b>':stars(rows[0],25);
    return `<div class="rateLine"><span>${icon}</span><span>${label} · ${size} 种</span><b class="gold">${+p.toFixed(4)}%</b><span>${+(p/size).toFixed(6)}%</span></div>`;
  });
  const tabs=['基础概率','十连第 10 抽','首次保障'].map((name,i)=>act('rates:'+i,name,'pill '+(i===tab?'gold':''))).join('');
  const source=KR.url+(m===3?76:k?79:78);
  const rule=tab===2?(m===3?'冲刺池独立计算，优先未获得的英雄。':(k?'首次 30 抽内保障一件五星专武。四星专武不会消耗保障。':'首次 30 抽内保障一名三星英雄。')+'自选寻呼机不累计保障。'):
    (tab===1?'第 10 抽使用独立概率，不受前 9 抽结果影响。':'适用于单抽和十连前 9 抽。')+(k?'白盒对应专武。非专属五星装备不属于白盒。':'三星英雄使用白盒。');
  popup(modes[m]+' · '+kinds[k]+'召唤概率',`<div class="help chances">
    <div class="row">${tabs}</div>
    <div class="rateLine rateHeader"><span>星级</span><span>本地范围</span><span>合计</span><span>每种约</span></div>${rows.join('')}
    <p>${rule}</p>
    <p class="muted"><a target="_blank" rel="noopener noreferrer" href="${source}">韩服 Daum 公告 ↗</a>　${m===3?'新手冲刺':KR.date}　分档概率按公告，单件按本地名单均分。${k?'仅抽初始形态，排除一星和进化形态。':''}</p></div>`,btn('range','查看召唤范围','yellow'));
}
function help(){
  popup('召唤说明',`<div class="help"><b class="gold">召唤方式</b><p>用左右箭头切换卡池。默认显示当日概率提升池，切到活动召唤可体验关闭概率提升的全池。自选召唤须设置 5 个目标。寻呼机足够时优先使用。每日折扣消耗 100 付费钻石，英雄与装备分别计次，概率提升池另计。北京时间零点刷新。</p><b class="gold">召唤奖励</b><p>首次召唤到三星英雄时附赠 1 级初始武器。重复英雄按星级转为 1、8、50 个英雄水晶。每次装备召唤可获 10 个魔法金属。心灵券能在商店兑换英雄及专属装备，概率提升心灵券跨日按 1 比 1 转为普通心灵券。</p><b class="gold">操作</b><p>在签收框内写下签名，松开后自动签收。普通包装拆开时点按可加速，出现提示后点按继续。跳过会保留新三星英雄和专属装备的演出。所有消耗与收藏仅在本机模拟。</p></div>`,btn('rates','召唤概率','yellow'));
}
let draft=[],view='',list=[],claimAt=0;
let storeCurrency='mile';
const metalOffers=[
  {id:9110264,cost:5000},{id:9110424,cost:5000},{id:0,cost:1000}
];
function storeProducts(){
  const k=state.kind;
  if(storeCurrency==='pick')return [get(up()[k])];
  return all[k].filter(v=>k?v.owner&&v.rarity>=3:v.rank===2)
    .sort((a,b)=>starsOf(a)-starsOf(b)||a.id-b.id);
}
function storeMenu(currency){
  const tabs=['mile','pick','metal'].map(c=>act('store:'+c,ico(c,26)+labels[c],'pill'+(c===currency?' gold':''))).join('');
  return `<div class="shopNav row">${tabs}<div class="row" title="持有余额">${amount(currency,state[currency])}</div></div>`;
}
function metalIcon(id,size){
  return id?slot(id,size):`<span class="boxIcon" style="width:${size}px;height:${size}px">${ico('items:random_accesory_box_epic',size-7)}</span>`;
}
function metalName(id){return id?get(id).name:'随机饰品箱'}
function metalStore(){
  view='metal';
  const offers=metalOffers.map(({id,cost})=>`<div class="metalOffer">
    ${metalIcon(id,86)}
    <div>${metalName(id)}<div class="small ${id&&collected(get(id))?'gold':'muted'}">${id?(collected(get(id))?'✓ 已获得':'未获得'):'兑换后自动开启'}</div></div>
    ${act('offer:'+id,amount('metal',cost),'btn cyan','兑换'+metalName(id))}
  </div>`).join('');
  const drops=GT.accessories.map(id=>`<div class="col ${collected(get(id))?'gold':''}">${slot(id,68)}<span>${collected(get(id))?'✓ ':''}${get(id).name}</span></div>`).join('');
  popup('心灵券商店',storeMenu('metal')+`<div class="metalOffers">${offers}</div>
    <div class="dropInfo row">随机饰品箱<span class="muted small">每箱 1 件，各 20%</span></div>
    <div class="metalDrops">${drops}</div>`,btn('close','关闭','yellow'),true);
}
function confirmMetal(id){
  const offer=metalOffers.find(o=>o.id===id);
  if(!offer||view!=='metal')return;
  if(state.metal<offer.cost)return toast('魔法金属不足，还需 '+num(offer.cost-state.metal)+' 个');
  popup('确认兑换',`<div class="metalReview col">${metalIcon(id,100)}${metalName(id)}
    <div class="muted small">${id?'获得指定饰品 1 件':'立即开启，五种饰品各有 20% 概率获得'}</div>
    <div class="row">${amount('metal',state.metal)}　➜　<span class="gold">${amount('metal',state.metal-offer.cost)}</span></div>
    </div>`,btn('store:metal','取消')+btn('redeem:'+id,amount('metal',offer.cost),'yellow'));
}
function redeemMetal(id){
  const offer=metalOffers.find(o=>o.id===id);
  if(!offer||view!=='metal'||!modal.querySelector('[data-act="redeem:'+id+'"]')||state.metal<offer.cost)return;
  const v=get(id||GT.accessories[uniform(GT.accessories.length)]);
  state.metal-=offer.cost;
  const result=grant(v);
  render();
  popup(id?'兑换成功':'随机饰品箱 · 获得饰品',`<div class="metalReview col">${slot(v.id,112)}<span class="gold">${result.fresh?'NEW　':''}${v.name} × 1</span>
    <div class="muted small">累计获得 ${num(state.owned[v.id])} 件　·　剩余 ${num(state.metal)} 魔法金属</div></div>`,
    btn('store:metal','返回商店')+btn('close','确定','yellow'));
}
function choose(type,currency=state.mode===2?'pick':'mile'){
  if(type==='store'){
    if(currency==='metal')return metalStore();
    storeCurrency=currency==='pick'?'pick':'mile';
  }
  const {kind:k,mode:m}=state;
  view=type;
  const wish=type==='wish',shopView=type==='store',reward=type==='reward';
  draft=visibleWishes(k);
  const pool=all[k].filter(v=>k?v.select:v.rank===2);
  list=wish?pool:shopView?storeProducts():reward?GT.boxes[claimAt===20?0:1].Rewards.map(row=>get(row.CharacterId||row.ItemId)).filter(Boolean):type==='collection'?pools[k].flat().reverse():groups().flatMap(g=>g.rows).reverse();
  if(type==='collection'&&k===1)list=list.filter(v=>v.stars>=2);
  list=list.filter(eligibleEntry);
  const title=wish?'选择'+kinds[k]+'心愿单':shopView?'心灵券商店':reward?'新手冲刺 · 选择奖励':type==='range'?modes[m]+' · '+kinds[k]+'召唤范围':kinds[k]+'召唤图鉴';
  const count=list.filter(collected).length;
  popup(title,(shopView?storeMenu(storeCurrency):'')+`<div class="tools row"><input placeholder="搜索名称" id="search" maxlength="40"><span id="status" class="gold">${wish?'':'已获得 '+count+' / '+list.length}</span>
  ${wish?act('clearWish','清空','pill')+act('randomWish','随机选择','pill'):''}
  ${reward&&claimAt===20?act('crystals','选择 50 英雄水晶','pill'):''}</div><div class="list scroll"></div>`,
  wish?btn('close','取消')+btn('saveWish','确定','yellow'):(type==='range'?btn('collection','全部图鉴'):'')+btn('close','关闭','yellow'),true);
  $('#search').oninput=updateList;updateList();
}
function exchangeCost(v){return storeCurrency==='pick'?200:v.type&&v.stars===4?100:300}
function updateList(){
  const wish=view==='wish',q=$('#search').value.trim().toLowerCase();
  if(wish)$('#status').textContent='已选择 '+draft.length+' / 5';
  $('.list').innerHTML=list.filter(v=>(v.name+' '+v.id+' '+(get(v.owner)?.name||'')+' '+(v.role||'')+(v.element||'')).toLowerCase().includes(q)).map(v=>{
    const chosen=wish&&draft.includes(v.id),owned=collected(v);
    return act('entry:'+v.id,slot(v.id,79,chosen?'chosen':view==='store'&&owned?'storeOwned':'')+`<span class="txt ${owned?'gold':''}">${owned&&view!=='store'?'✓ ':''}${v.short||v.name}</span>`+(view==='store'?`<span class="storePrice gold row">${ico(storeCurrency,20)} ${exchangeCost(v)}</span>`:''),'entry col'+(['collection','range'].includes(view)&&!owned?' unowned':''),v.name+' · '+rankName(v)+' · '+starsOf(v)+'星'+(owned?' · 已获得':' · 未获得'));
  }).join('')||'<span class="muted" style="grid-column:1/-1">未找到匹配的目标</span>';
}
function entry(id){
  const v=get(id);
  if(!eligibleEntry(v))return;
  if(view==='wish'){
    if(draft.includes(id))draft=draft.filter(x=>x!==id);
    else if(draft.length<5)draft.push(id);
    else return toast('已选满 5 个，请先取消一个目标');
    updateList();return;
  }
  const store=view==='store',reward=view==='reward';
  popup(v.name,`<div class="row" style="min-height:228px">${slot(id,158)}<div class="col" style="gap:12px;width:300px">${stars(v,30)}
  ${v.type?rankName(v)+' · 初始 '+v.stars+' 星<br>'+(get(v.owner)?.name||'')+(v.owner?' 专属装备':'装备')+'　Lv.20':v.element+'　'+v.role}<span class="muted">已获得 ${(state.owned[id]||0)+(v.type?GT.evolved.reduce((n,x)=>n+(x.base===id?(state.owned[x.id]||0):0),0):0)} 次</span>${state.equipped[id]?giftLine(v):''}
  ${store?'<span class="gold">消耗 '+exchangeCost(v)+' 张'+labels[storeCurrency]+'</span>':''}</div></div>`,
  btn('list','返回')+(store?btn('buy:'+id,'兑换','yellow'):reward?btn('take:'+id,'选择','yellow'):btn('preview:'+id,'预览登场','yellow')));
}
function history(k){
  const logs=state.history[k].filter(run=>run.items.some(item=>eligibleEntry(get(item.id)))),total=state.total[k];
  const {draws,hits,misses,incomplete}=state.stats[k];
  const rate=draws?(100*hits/draws).toFixed(2)+'%':'—';
  const base=(k?KR.gear[4]:KR.hero[2])/100;
  const metrics=[
    [kinds[k]+'累计',num(total)+' 抽'],
    [k?'专属装备':'三星英雄',num(hits)+' 次'],
    ['实际出货率',rate],
    ['平均每次出货',hits?(draws/hits).toFixed(1)+' 抽':'—'],
    ['连续未出',draws?(incomplete?'≥ ':'')+num(misses)+' 抽':'—']
  ];
  const note=draws<total?'旧存档明细不全，专武统计仅覆盖最近 '+num(draws)+' 抽':k?'五星装备共 '+num(state.high[k])+' 件':'含保障和重复英雄';
  popup('召唤记录',`<div class="historyHead row">${kinds.map((v,i)=>act('log:'+i,v+'召唤','pill '+(k===i?'gold':''))).join('')}
      <span>英雄与装备合计　<b class="gold num">${num(state.total[0]+state.total[1])} 抽</b></span></div>
    <div class="drawStats">${metrics.map(([label,value])=>`<div>${label}<strong class="num">${value}</strong></div>`).join('')}</div>
    <div class="historyNote row"><span>${k?'四、五星专武':'三星英雄'}基础概率 ${base}%　·　${note}</span><span>最近 30 组</span></div>
    <div class="log scroll">${logs.map(run=>`<article><span class="date">${new Date(run.time).toLocaleString('zh-CN')}</span><div class="gold">${modes[run.mode]}　${run.items.length} 次</div><div class="row" style="margin-top:12px">${run.items.filter(v=>eligibleEntry(get(v.id))).map(v=>act('detail:'+v.id,slot(v.id,72),'',get(v.id).name)).join('')}</div></article>`).join('')||'<p class="muted" style="text-align:center">暂无召唤记录</p>'}</div>`,btn('close','关闭'),true);
}
const bonus={gem:[2700,27000,270000],paid:[100,300,3000],ticket:[1,10,100],select:[1,10,100]};
function resources(){
  const rows=Object.entries(bonus).map(([k,steps])=>`
    <div class="resourceRow">
      <span class="resourceLabel">${labels[k]}</span>${ico(k,32)}
      <output class="num" data-balance="${k}" aria-label="${labels[k]}余额">${num(state[k])}</output>
      ${steps.map(step=>act('add:'+k+':'+step,'＋ '+num(step),'btn cyan',labels[k]+' ＋ '+num(step))).join('')}
    </div>`).join('');
  popup('补充模拟资源',`<div class="resourceList">${rows}</div>`,btn('close','确定','yellow'));
  modal.querySelector('.dialog').classList.add('resourceDialog');
}
function addResource(key,step){
  if(!Object.hasOwn(bonus,key)||!bonus[key].includes(step))return;
  if(!Number.isSafeInteger(state[key]+step))return toast('已达到模拟资源上限');
  state[key]+=step;save();
  const out=modal.querySelector('[data-balance="'+key+'"]');
  if(out){
    out.textContent=num(state[key]);
    out.animate([{color:'#ffdc68',transform:'scale(1.07)'},{color:'#fff',transform:'scale(1)'}],{duration:310});
  }
  const balance=shop.querySelector('.balance[title="'+labels[key]+'"] .num');
  if(balance)balance.textContent=num(state[key]);
  for(const n of [1,10]){
    const cost=shop.querySelector('[data-act="draw:'+n+'"] .amount');
    const [kind,count]=price(n);
    if(cost&&cost.dataset.currency!==kind)cost.outerHTML=summonCost(kind,count);
  }
}
function settings(){
  const option=(label,control)=>`<div class="options">${label}${control}</div>`;
  const toggle=(action,on)=>btn(action,on?'已开启':'已关闭',on?'cyan':'');
  const regions=['global','jp'].map((key,i)=>btn('artRegion:'+key,i?'日服':'全球',state.artRegion===key?'cyan':'')).join('');
  popup('模拟设置',[
    option('音乐与音效',toggle('audio',!state.muted)),
    option('跳过签名',toggle('signOption',state.skipSign)),
    option('允许联动角色',toggle('collabOption',state.allowCollab)),
    option('角色立绘',`<div class="artSwitch row">${regions}</div>`),
    option('模拟资源',btn('resources','补充')),
    volatile?'<p class="small muted">当前浏览器未允许保存，关闭页面后进度将丢失。</p>':''
  ].join(''),btn('reset','重置存档')+btn('close','确定','yellow'));
}
function claim(n){
  if(state.dash<n||state.claimed.includes(n)){toast(state.dash<n?'累计召唤 '+n+' 次后可领取':'该奖励已领取');return}
  if(n===10){state.ticket+=10;state.claimed.push(n);render();toast('获得 10 个召唤寻呼机');return}
  claimAt=n;choose('reward');
}
function changeMode(m){
  state.mode=(m+(state.kind?3:4))%(state.kind?3:4);render();
}
function dispatch(action){
  const [key,arg,step]=action.split(':'),id=Number(arg);
  if(key==='skip'){skipSequence();return}
  if(!cinema.hidden)return;
  if(key!=='mute'&&key!=='audio')music();
  switch(key){
    case 'home':state.kind=0;state.mode=2;render();break;
    case 'kind':state.kind=id;if(id&&state.mode===3)state.mode=0;render();break;
    case 'mode':changeMode(id);break;
    case 'prev':case 'next':changeMode(state.mode+(key==='next'?1:-1));break;
    case 'settings':settings();break;
    case 'reset':popup('重置存档','将清除本地召唤记录、收藏、心愿单和资源进度。',btn('close','取消')+btn('resetOK','确认重置','yellow'));break;
    case 'resetOK':state=fresh();stopSounds();closeModal();render();toast('已重置本地存档');break;
    case 'audio':case 'mute':state.muted=!state.muted;stopSounds();music();render();if(key==='audio')settings();break;
    case 'artRegion':state.artRegion=arg==='jp'?'jp':'global';render();settings();break;
    case 'collabOption':state.allowCollab=!state.allowCollab;render();settings();break;
    case 'signOption':state.skipSign=!state.skipSign;save();settings();break;
    case 'resources':resources();break;
    case 'add':addResource(arg,Number(step));break;
    case 'claim':claim(id);break;
    case 'help':help();break;
    case 'rates':rates(id||0);break;
    case 'detail':toast(get(id).name);break;
    case 'history':case 'log':history(arg?id:state.kind);break;
    case 'entry':entry(id);break;
    case 'store':choose('store',arg);break;
    case 'offer':confirmMetal(id);break;
    case 'redeem':redeemMetal(id);break;
    case 'wish':case 'range':case 'collection':choose(key);break;
    case 'list':choose(view,storeCurrency);break;
    case 'clearWish':draft=[];updateList();break;
    case 'randomWish':draft=[];while(draft.length<5){const v=list[uniform(list.length)].id;if(!draft.includes(v))draft.push(v)}updateList();break;
    case 'saveWish':
      if(draft.length!==5)return toast('请选择 5 个目标');
      state.wish[state.kind]=draft;closeModal();render();break;
    case 'crystals':case 'take':
      if(state.claimed.includes(claimAt))return;
      if(id)grant(get(id));else state.crystal+=50;
      state.claimed.push(claimAt);closeModal();render();toast('获得 '+(id?get(id).name:'50 个英雄水晶'));break;
    case 'buy':{
      if(view!=='store'||!eligibleEntry(get(id))||!storeProducts().some(v=>v.id===id))return;
      const c=storeCurrency,v=get(id),price=exchangeCost(v);
      if(state[c]<price)return toast(labels[c]+'不足');
      state[c]-=price;grant(v);render();choose('store',c);toast('兑换成功　'+v.name);break;
    }
    case 'preview':closeModal();preview(get(id));break;
    case 'draw':confirmDraw(arg);break;
    case 'confirm':confirm();break;
    case 'close':closeModal();break;
    case 'back':closeModal();render();break;
    case 'again':confirmDraw(arg);break;
    case 'best':highlight(id);break;
  }
}
document.addEventListener('click',e=>{
  const button=e.target.closest('[data-act]');
  if(button){dispatch(button.dataset.act);return}
  if(e.target===modal){closeModal();return}
  if(!cinema.hidden)advance();
});
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'){
    if(!modal.hidden)closeModal();else if(!cinema.hidden)skipSequence();else if(!results.hidden)render();
    return;
  }
  if(!modal.hidden)return;
  if(!cinema.hidden&&[' ','Enter'].includes(e.key)){e.preventDefault();if(!e.repeat)advance();return}
  if(!shop.hidden&&['ArrowLeft','ArrowRight'].includes(e.key))dispatch(e.key==='ArrowLeft'?'prev':'next');
});
rollover();render();
if(volatile)toast('无法访问本地存档，本次仅保存至页面关闭');
