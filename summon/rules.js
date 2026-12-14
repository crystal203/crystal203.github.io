const byId=new Map([...GT.heroes,...GT.weapons,...GT.evolved].map(v=>[v.id,v]));
const get=id=>byId.get(Number(id));
const kinds=['英雄','装备'], modes=['活动召唤','自选召唤','概率提升召唤','新手冲刺召唤'];
const grade=[['普通','稀有','传奇'],['普通','稀有','传奇','史诗','超凡']];
// Keep evolved IDs addressable for old receipts. Only initial forms are eligible.
const starsOf=v=>v.type?v.stars:v.rank+1;
const qualityOf=v=>v.type?v.rarity:v.rank;
const rankName=v=>grade[Number(!!v.type)][qualityOf(v)];
const all=[GT.heroes,GT.weapons.filter(v=>v.base===v.id)];
const pools=all.map((rows,k)=>grade[k].map((_,rank)=>rows.filter(v=>qualityOf(v)===rank)));
const day=()=>Math.floor((Date.now()-Date.parse(GT.anchor))/86400000);
const up=(date=day())=>GT.calendar[(date%GT.calendar.length+GT.calendar.length)%GT.calendar.length];
const standardGear=pools[1].slice(1).map(group=>group.filter(x=>!x.owner));
const exclusive=all[1].filter(x=>x.owner);
const storageKey='gt-summon.save.1';
function emptyStats(){return {draws:0,hits:0,misses:0,incomplete:false}}
function recordDraw(stats,hit){
  stats.draws++;
  if(hit){
    stats.hits++;stats.misses=0;stats.incomplete=false;
  }else stats.misses++;
}
function restoreStats(){
  // Old saves counted all five-star gear together. Only receipts identify exclusives.
  return state.history.map((logs,k)=>{
    const stats=emptyStats();
    for(const run of logs.slice().reverse())for(const item of run.items){
      const v=get(item.id);
      recordDraw(stats,k?!!v?.owner:v?.rank===2);
    }
    if(stats.draws<state.total[k]&&!stats.hits)stats.incomplete=true;
    if(!k){
      stats.draws=state.total[k];stats.hits=state.high[k];
      if(!stats.hits){stats.misses=stats.draws;stats.incomplete=false}
    }
    return stats;
  });
}
function fresh(){
  return {gem:270000,paid:3000,ticket:0,select:0,mile:0,crystal:0,metal:0,pick:0,day:day(),daily:{},
    owned:{},equipped:{},history:[[],[]],stats:[emptyStats(),emptyStats()],total:[0,0],high:[0,0],wish:[[],[]],initial:0,got:false,gearInitial:0,gearGot:false,dash:0,dashWon:false,
    claimed:[],allowCollab:false,artRegion:"global",skipSign:false,muted:false,kind:0,mode:2};
}
let state=fresh();
let volatile=false;
try{
  const saved=JSON.parse(localStorage.getItem(storageKey));
  if(saved){
    Object.assign(state,saved);
    if(!saved.stats)state.stats=restoreStats();
  }
}catch{volatile=true}
function save(){
  try{localStorage.setItem(storageKey,JSON.stringify(state))}catch{volatile=true}
}
function collected(v){
  return !!state.owned[v.id] || !!(v.type&&GT.evolved.some(old=>old.base===v.id&&state.owned[old.id]));
}
function rollover(){
  if(state.day===day())return false;
  state.day=day();state.mile+=state.pick;state.pick=0;state.daily={};save();return true;
}
function scope(){return state.kind+'-'+Number(state.mode===2)}
// Keep the complete roster and save intact. Only project the eligible entries.
function eligibleEntry(v){return !!v&&(!v.collab||state.allowCollab)}
function visibleWishes(kind){return state.wish[kind].filter(id=>eligibleEntry(get(id)))}
function targets(){
  const {kind,mode}=state;
  if(mode===2)return [up()[kind]];
  if(mode===3)return GT.starter.hero_ids;
  if(mode===1)return visibleWishes(kind);
  return [];
}
// All weight tables use integer units. The same groups drive the dialog, range and RNG.
function groups(tenth=false,guaranteed=false){
  const {kind,mode,owned}=state;
  const selected=targets().map(get);
  if(!kind){
    let top=(selected.length?selected:pools[0][2]).filter(eligibleEntry);
    if(mode===3&&top.some(x=>!owned[x.id]))top=top.filter(x=>!owned[x.id]);
    const weights=guaranteed?[0,0,10000]:tenth?KR.heroTen:KR.hero;
    return weights.map((weight,i)=>({weight,rows:i===2?top:pools[0][i].filter(eligibleEntry),
      label:i===2&&mode?['','心愿英雄','当期英雄','冲刺英雄'][mode]:grade[0][i]}));
  }
  const weights=tenth?KR.gearTen:KR.gear;
  const result=guaranteed?[]:standardGear.map((rows,i)=>({weight:weights[i],rows,label:'非专属装备'}));
  const eligible=guaranteed?exclusive.filter(v=>v.stars===5):exclusive;
  if(mode===2){
    const [pick,other]=guaranteed?KR.guarantee:KR.pickup;
    result.push({weight:pick,rows:selected,label:'当期专武'},
      {weight:other,rows:eligible.filter(v=>v.id!==selected[0].id),label:'其他专武'});
  }else{
    const wish=mode===1&&selected.length===5;
    result.push({weight:guaranteed?10000:weights[4],rows:wish?selected:eligible,label:wish?'心愿专武':'专属装备'});
  }
  return result;
}
function rollFrom(table,random){
  const group=table[rateRoll(table.map(x=>x.weight),random)];
  return group.rows[random(group.rows.length)];
}
function uniform(max){
  const buf=new Uint32Array(1),limit=4294967296-4294967296%max;
  do{crypto.getRandomValues(buf)}while(buf[0]>=limit);
  return buf[0]%max;
}
function rateRoll(weights,random){
  let n=random(weights.reduce((a,b)=>a+b));
  return weights.findIndex(w=>(n-=w)<0);
}
// GatchaTheatre.GetGachaRank uses IsExclusive, then the zero-based receipt Rank.
function presentation(v){
  const weapon=!!v.type, rank=starsOf(v)-1;
  const tier=weapon?(v.owner?2:Number(rank>2)):v.rank;
  return {id:v.id,rank,stars:starsOf(v),rarity:qualityOf(v),weapon,tier};
}
function grant(v){
  const weapon=!!v.type, fresh=!collected(v);
  const converted=weapon||fresh?0:GT.crystals[v.rank];
  state.crystal+=converted;
  state.owned[v.id]=(state.owned[v.id]||0)+1;
  return {...presentation(v),fresh,converted};
}
function price(n,daily=false){
  if(daily)return ['paid',100];
  if(state.mode===1&&state.select>=n)return ['select',n];
  if(state.ticket>=n)return ['ticket',n];
  return ['gem',n===1?GT.costs.single:GT.costs.ten];
}
function canDraw(n,currency,cost){
  if(state.mode===1&&targets().length!==5)return '请先在心愿单中选择 5 个目标';
  if(state.mode===3&&state.dash+n>30)return '已超出新手冲刺召唤的剩余次数';
  if(currency==='paid'&&state.daily[scope()])return '今日已使用折扣召唤';
  if(state[currency]<cost)return '余额不足，可在顶部资源栏补充模拟资源';
  return '';
}
function draw(n,currency,cost,random=uniform){
  const {kind,mode}=state;
  const error=canDraw(n,currency,cost);
  if(error)throw Error(error);
  state[currency]-=cost;
  if(currency==='paid')state.daily[scope()]=true;
  state[mode===2?'pick':'mile']+=n;
  if(kind)state.metal+=10*n;
  const items=[];
  for(let i=0;i<n;i++){
    const starter=mode===3;
    const counts=currency!=='select';
    if(starter)state.dash++;
    const guarantee=starter?!state.dashWon&&state.dash===GT.starter.pity_count:
      counts&&(kind?!state.gearGot&&++state.gearInitial>=30:!state.got&&++state.initial>=30);
    const item=grant(rollFrom(groups(i===9,guarantee),random));
    if(starter){
      if(item.stars===3)state.dashWon=true;
    }else if(counts){
      if(kind&&item.tier===2&&item.stars===5)state.gearGot=true;
      if(!kind&&item.stars===3)state.got=true;
    }
    if(!kind&&item.fresh&&item.stars===3){
      const gift=GT.gifts[item.id];
      state.owned[gift.id]=(state.owned[gift.id]||0)+1;
      state.equipped[item.id]=gift.id;
      item.gift=gift.id;
    }
    items.push(item);
    recordDraw(state.stats[kind],item.tier===2);
    if(item.stars===(kind?5:3))state.high[kind]++;
  }
  state.total[kind]+=n;
  const run={items,kind,mode,time:Date.now(),currency,cost};
  state.history[kind].unshift(run);state.history[kind].length=Math.min(30,state.history[kind].length);
  save();return run;
}
