const elements={None:'虚属性',Fire:'火属性',Ice:'水属性',Earth:'土属性',Light:'光属性',Darkness:'暗属性'};
const classes={melee:'战士',projectile:'射手',tanker:'坦克',supporter:'辅助'};
const orderKey='gtcolo.hero-order.v1';

export function heroAiLabel(hero){
 const name=hero.ai?.Name??'';
 if(name.startsWith('PartyMemberInvaderKnight:'))return '刺客 AI';
 if(/^PartyMember(?:Projectile|Persisten:|Charge:)/.test(name))return '远程 AI';
 return '近战 AI';
}

export function heroLabels(hero){
 return [elements[hero.spec.ElementalType],classes[hero.spec.CoopClass],heroAiLabel(hero)];
}

export function setHeroTitle(element,hero){
 element.textContent=hero.key==='bridge_driver'?'狂暴列车长V':hero.title;
 GTI18n.bindText(element.firstChild,'hero:'+hero.key);
}

export function heroLevelLabel(hero){
 const stars=hero.stages.find(stage=>stage.id===hero.spec.Id).stars;
 return `Lv.${hero.level} · ${hero.spec.Rank>=6?'开花':stars+' 星'}`;
}

export function bindHeroPicker(dialog,heroes,drawPortrait,choose){
 const find=selector=>dialog.querySelector(selector);
 const list=find('#hero-choices'),orderList=find('#hero-order-list');
 const edit=find('#hero-order-edit'),sortTools=find('#hero-order-controls');
 const element=find('#hero-element'),job=find('#hero-job');
 const catalog=new Map(heroes.map(hero=>[hero.key,hero]));
 let order=[...catalog.keys()],member,party,dragKey;
 try{
  const saved=JSON.parse(localStorage.getItem(orderKey));
  if(Array.isArray(saved))order=[...new Set([...saved.filter(key=>catalog.has(key)),...order])];
 }catch{}
 for(const [select,labels] of [[element,elements],[job,classes]]){
  for(const [value,label] of Object.entries(labels)){
   if(heroes.some(hero=>hero.spec[select===element?'ElementalType':'CoopClass']===value))select.add(new Option(label,value));
  }
  select.onchange=render;
 }
 function render(){
  const cards=[];
  for(const key of order){
   const hero=catalog.get(key);
   if((element.value&&hero.spec.ElementalType!==element.value)||(job.value&&hero.spec.CoopClass!==job.value))continue;
   const current=key===member.key,occupied=party.some(p=>p!==member&&p.key===key);
   const button=document.createElement('button');
   button.type='button';button.className='hero-choice';button.dataset.hero=key;
   button.disabled=current||occupied;
   button.innerHTML='<canvas width="80" height="80" aria-hidden="true"></canvas><span></span><small class="hero-choice-tags"></small><small class="hero-choice-status"></small>';
   setHeroTitle(button.querySelector('span'),hero);
   button.querySelector('.hero-choice-tags').textContent=heroLabels(hero).join(' · ');
   button.querySelector('.hero-choice-status').textContent=current?'当前角色':occupied?'本队已选':heroLevelLabel(hero);
   button.title=hero.ai?.Name??'';
   button.onclick=()=>{dialog.close();choose(member,hero);};
   drawPortrait(button.querySelector('canvas'),hero).catch(()=>{});
   cards.push(button);
  }
  list.replaceChildren(...cards);
  find('#hero-empty').hidden=cards.length>0;
 }
 function saveOrder(next,focusKey,offset){
  order=next;
  try{localStorage.setItem(orderKey,JSON.stringify(order));}catch{}
  render();
  renderOrder();
  if(focusKey&&offset){
   const row=[...orderList.children].find(item=>item.dataset.hero===focusKey);
   const buttons=[...row.querySelectorAll('button')];
   (buttons.find(button=>Number(button.dataset.offset)===offset&&!button.disabled)??buttons.find(button=>!button.disabled))?.focus();
  }
 }
 function renderOrder(){
  orderList.replaceChildren(...order.map((key,index)=>{
   const row=document.createElement('li'),name=document.createElement('span');
   row.dataset.hero=key;row.draggable=true;
   name.textContent=catalog.get(key).name;row.append(name);
   for(const [offset,label,icon] of [[-1,'上移','↑'],[1,'下移','↓']]){
    const button=document.createElement('button');
    button.type='button';button.dataset.offset=offset;button.textContent=icon;
    button.setAttribute('aria-label',label+name.textContent);
    const next=index+offset;
    button.disabled=next<0||next>=order.length;
    button.onclick=()=>{
     const updated=order.slice();
     [updated[index],updated[next]]=[updated[next],updated[index]];
     saveOrder(updated,key,offset);
    };
    row.append(button);
   }
   return row;
  }));
 }
 orderList.ondragstart=event=>{
  dragKey=event.target.closest('li')?.dataset.hero;
  if(!dragKey)return;
  event.dataTransfer.setData('text/plain',dragKey);
  event.dataTransfer.effectAllowed='move';
 };
 orderList.ondragover=event=>{if(dragKey&&event.target.closest('li'))event.preventDefault();};
 orderList.ondrop=event=>{
  const row=event.target.closest('li'),key=row?.dataset.hero;
  if(!dragKey||!key||key===dragKey)return;
  event.preventDefault();
  const index=order.indexOf(key);
  const updated=order.filter(key=>key!==dragKey);
  updated.splice(index,0,dragKey);
  dragKey=null;
  saveOrder(updated);
 };
 orderList.ondragend=()=>{dragKey=null;};
 function editing(active){
  sortTools.hidden=orderList.hidden=!active;
  list.hidden=find('#hero-filters').hidden=active;
  find('#hero-empty').hidden=active||list.children.length>0;
  if(active)renderOrder();
 }
 edit.onclick=()=>{editing(true);find('#hero-order-done').focus();};
 find('#hero-order-done').onclick=()=>{editing(false);edit.focus();};
 find('#hero-order-reset').onclick=()=>saveOrder([...catalog.keys()]);
 find('#close-picker').onclick=()=>dialog.close();
 return (slot,team)=>{
  member=slot;party=team;
  find('#hero-picker-title').textContent=`${slot.team?'敌方':'我方'}第 ${team.indexOf(slot)+1} 位 · 更换角色`;
  render();
  editing(false);
  dialog.showModal();
 };
}
