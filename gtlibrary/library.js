import {loadCatalog,catalogEntities} from './gtaudio/catalog.js';
const $=id=>document.getElementById(id),views=['atlas','spine','fx','map','video','mmd','online','colosseum','wiki','audio'],titles={atlas:'图集',spine:'像素动画',fx:'特效',map:'地图',video:'动画',mmd:'舞蹈',online:'在线玩',colosseum:'圆形角斗场',wiki:'角色图鉴',audio:'音频'};
let registry=null,mapEntities=[],resourceEntities=[],wikiCatalog=null,wikiEntities=[],audioEntities=[];
function rebuildSearch(){
 const people=registry?Object.values(registry.entities):[],keys=new Set();
 const key=e=>e.kind==='atlasRegion'||e.kind==='atlasSheet'?JSON.stringify(['atlas',e.atlas]):e.kind==='spine'?JSON.stringify(['spine',e.spine]):JSON.stringify(['fx',e.fx]);
 for(const e of people){if(e.atlas)keys.add(JSON.stringify(['atlas',e.atlas]));if(e.spine)keys.add(JSON.stringify(['spine',e.spine]));}
 if(wikiCatalog)GTWikiCatalog.enrich(wikiCatalog,registry);
 const represented=new Set(people.filter(e=>e.wiki).map(e=>e.wiki.hero));
 searchItems=[...audioEntities,...people,...wikiEntities.filter(e=>!represented.has(e.id)),...mapEntities,...resourceEntities.filter(e=>!keys.has(key(e)))];
}

function resolveSelection(value){
 if(value?.view==='audio'||value?.clip)return audioEntities.find(e=>e.audio.clip===value.clip||e.id===value.resource)||null;
 if(value?.view==='map'||value?.map)return mapEntities.find(e=>e.id===value.map||e.id===value.resource)||null;
 if(value?.view==='wiki'||value?.hero){const hero=wikiCatalog&&GTWikiCatalog.resolve(wikiCatalog,value);if(hero)return {...(registry&&GTRegistry.resolve(registry,{name:hero.id})),...wikiEntities.find(e=>e.id===hero.id)};}
 const found=resourceEntities.find(e=>e.id===value?.resource)||(registry?GTRegistry.resolve(registry,value):null)||resourceEntities.find(e=>e.atlas?.sheet===value?.sheet&&e.atlas?.query===(value.query||value.name))||null;
 const linked=found&&registry?GTRegistry.associate(registry,found):found;
 const hero=wikiCatalog&&GTWikiCatalog.resolve(wikiCatalog,value);
 return linked?(hero?{...linked,wiki:{hero:hero.id}}:linked):hero?wikiEntities.find(e=>e.id===hero.id):null;
}
let active=null,frame=null,entity=null,route=null;
const states={};let searchItems=[];
function readRoute(){const params=new URLSearchParams(location.hash.slice(1));const result=Object.fromEntries(params);result.view=views.includes(result.view)?result.view:'atlas';return result;}
function encode(state){const params=new URLSearchParams();for(const key of ['view','resource','name','folder','character','sheet','query','effect','map','category','hero','stage','costume','illust','direction','appearance','skin','weapon','level','weaponLevel','clip','kind','group','q','role','element','rarity'])if(state[key])params.set(key,state[key]);return params.toString();}
function navigate(state){if(state)location.hash=encode(state);}
function renderTitle(){
  const label=entity?GTI18n.name(GTI18n.entityCode(entity),entity.name)+' · ':'';
  document.title=label+titles[active]+' | 坎公资源库';
}
function renderContext(){
  $('context').textContent=active==='online'?'在线玩 · 世界 1 / 1-1 旅馆':entity?GTI18n.name(GTI18n.entityCode(entity),entity.name)+' · '+entity.id:'浏览全部资源';
  $('related').replaceChildren();
  if(entity)for(const view of (entity.audio?['audio']:entity.map?['map']:views.filter(v=>!['map','video','online','colosseum','audio'].includes(v)))){if(view==='mmd'&&active===view)continue;const b=document.createElement('button'),target=GTRegistry.route(entity,view);b.textContent=titles[view]+(target?'':' · 暂无');b.disabled=!target;b.title=target?'打开关联的'+titles[view]:'索引中没有对应资源';b.onclick=()=>navigate(target);$('related').append(b);}
}
function syncColosseumLanguage(){
  if(active!=='colosseum'||!frame)return;
  const origin=new URL(frame.src).origin;
  frame.contentWindow?.postMessage(
    {channel:'gt-library',type:'language',locale:GTI18n.locale},origin);
}
function open(){
  const next=readRoute();if(route&&encode(next)===encode(route))return;
  if(active&&route){
    states[active]={...route};
    if(active==='map'&&route.kind==='mmd-stage')delete states.map.kind;
  }
  document.body.classList.remove('map-presentation');document.body.classList.toggle('map-workspace',['map','video','online','colosseum'].includes(next.view));route=next;active=next.view;entity=resolveSelection(next);renderContext();
  renderTitle();
  for(const b of document.querySelectorAll('nav button')){b.setAttribute('aria-current',b.dataset.view===active?'page':'false');}
  if(frame){try{frame.contentWindow.GTBridge?.dispose();}catch{}frame.remove();}
  $('status').hidden=false;$('status').textContent='正在打开'+titles[active]+'…';
  frame=document.createElement('iframe');frame.title=titles[active]+'工作区';
  const url=active==='colosseum'
    ?new URL(new URL('.',location.href).pathname==='/'?'https://crystal203.github.io/gtcolo/':'/gtcolo/index.html',location.href)
    :new URL('apps/'+active+'/index.html',location.href);
  for(const [key,value] of Object.entries(next))if(key!=='view')url.searchParams.set(key,value);
  if(active==='colosseum')url.searchParams.set('gt-language',GTI18n.locale);
  frame.src=url.href;frame.onload=()=>{$('status').hidden=true;syncColosseumLanguage();};
  $('workspace').append(frame);
}
for(const b of document.querySelectorAll('nav button'))b.onclick=()=>{
  if(active===b.dataset.view)return;
  if(['online','video','colosseum'].includes(b.dataset.view)){navigate(states[b.dataset.view]||{view:b.dataset.view});return;}
  if(b.dataset.view==='mmd'&&active==='spine'&&route.folder==='character'&&route.name){
    navigate({view:'mmd',name:route.name,folder:route.folder,skin:route.skin});return;
  }
  const related=GTRegistry.route(entity,b.dataset.view);
  if(entity&&!related){$('status').textContent='当前角色没有对应的'+titles[b.dataset.view]+'，已打开全部资源。';}
  const saved=states[b.dataset.view];navigate(saved&&(!entity||entity.map||b.dataset.view==='map'||saved.resource===entity.id||(b.dataset.view==='wiki'&&saved.hero===entity.wiki?.hero))?saved:related||{view:b.dataset.view});
};
window.addEventListener('message',event=>{
  if(event.origin!==location.origin||event.source!==frame?.contentWindow||event.data?.channel!=='gt-library')return;
  // Ignore late messages while the address already points to the next workspace.
  if(encode(readRoute())!==encode(route))return;
  const data=event.data;
  if(data.type==='map-layout'&&active==='map'){document.body.classList.toggle('map-presentation',data.mode==='presentation');return;}
  if(data.type==='navigate'){
    if(data.params?.kind==='mmd-stage'){
      if(active==='mmd'&&data.view==='map'){
        const saved=states.map;
        const selection=data.selection?.map?data.selection:saved;
        navigate({...selection,view:'map',kind:'mmd-stage'});
        return;
      }
      if(active==='map'&&data.view==='mmd'){
        navigate({...states.mmd,view:'mmd',kind:'mmd-stage'});
        return;
      }
    }
    if(data.view==='mmd'&&active==='spine'&&data.selection?.folder==='character'&&data.selection.name){
      navigate({view:'mmd',...data.selection,...data.params});return;
    }
    if(!registry)return;
    const selected=resolveSelection(data.selection),target=GTRegistry.route(selected,data.view);
    if(target)navigate({...target,...data.selection,...data.params});
    return;
  }
  if(data.type==='selection'){
    const selected=resolveSelection({view:active,...data.selection});entity=selected;
    route={view:active,...data.selection,...(selected?{resource:selected.id}:{resource:''})};
    history.replaceState(null,'','#'+encode(route));renderContext();
    renderTitle();
  }
});
function search(){
  const q=$('library-search').value.trim().toLowerCase();$('results').replaceChildren();if(!q){$('results').hidden=true;return;}
  const matched=GTResourceCatalog.search(searchItems,q),represented=new Set(matched.flatMap(e=>GTFavorites.keysForEntity(e).map(([scope,id])=>GTAliases.key(scope,id))));for(const row of GTAliases.entries())if(row.route&&GTAliases.matches(row.scope,row.id,q,row.label)&&!represented.has(GTAliases.key(row.scope,row.id)))matched.push({id:row.id,name:row.label,aliasRecord:row,[row.route.view]:{}});
  const info=document.createElement('p');info.textContent=matched.length?'找到 '+matched.length+' 项，显示前 40 项':'未找到资源，可在各功能中选择图集或上传本地文件。';$('results').append(info);
  for(const e of matched.slice(0,40)){const b=document.createElement('button'),text=document.createElement('span'),code=document.createElement('small'),kinds=document.createElement('span');text.textContent=e.name;const aliasKey=(e.aliasRecord?[[e.aliasRecord.scope,e.aliasRecord.id]]:GTFavorites.keysForEntity(e)).find(([scope,id])=>GTAliases.get(scope,id).length);if(aliasKey)GTAliases.bindText(text,...aliasKey,e.name,{hover:b});code.textContent=e.id;text.append(code);kinds.className='kinds';kinds.textContent=views.filter(v=>e[v]).map(v=>titles[v]).join(' · ');b.append(text,kinds);b.onclick=()=>{navigate(e.aliasRecord?.route||GTRegistry.route(e,e[active]?active:views.find(v=>e[v])));$('results').hidden=true;};$('results').append(GTFavorites.row(b,...(e.aliasRecord?[e.aliasRecord.scope,e.aliasRecord.id]:GTFavorites.entityKey(e)),e.name));}
  $('results').hidden=false;
}
$('search-form').onsubmit=e=>{e.preventDefault();search();};let timer;$('library-search').oninput=()=>{clearTimeout(timer);timer=setTimeout(search,180);};
document.addEventListener('keydown',e=>{if(e.key==='Escape')$('results').hidden=true;});document.addEventListener('click',e=>{if(!e.target.closest('#results,#search-form'))$('results').hidden=true;});
$('manage-aliases').onclick=()=>GTAliases.manage();addEventListener('gt-aliases-change',()=>{if($('library-search').value)search();});
$('help').onclick=()=>$('help-dialog').showModal();$('close-help').onclick=()=>$('help-dialog').close();
addEventListener('gt-language-change',()=>{syncColosseumLanguage();renderContext();renderTitle();if(!$('results').hidden)search();});
window.addEventListener('hashchange',open);open();
GTRegistry.load().then(value=>{
  registry=value;rebuildSearch();entity=resolveSelection(route);renderContext();
  if($('library-search').value)search();
}).catch(error=>{$('context').textContent=error.message;});
// Register after the workspace starts; never precache the entire resource library.
if('serviceWorker' in navigator&&location.protocol==='https:'){
  const register=()=>navigator.serviceWorker.register('sw.js',{scope:'./',updateViaCache:'none'}).catch(error=>console.debug('资源缓存未启用',error));
  if('requestIdleCallback' in window)requestIdleCallback(register,{timeout:2000});else setTimeout(register,0);
}

GTMapCatalog.load().then(c=>{const directory=GTMapCatalog.navigation(c);mapEntities=c.maps.map(m=>({id:m.id,name:m.title||m.name,aliases:[m.group,m.id,...directory.path(m.category).flatMap(n=>[n.label,...(n.aliases||[])])],map:{map:m.id,category:m.category}}));rebuildSearch();entity=resolveSelection(route);renderContext();if($("library-search").value)search();}).catch(e=>console.debug(e));

GTResourceCatalog.load().then(c=>{resourceEntities=c.entities;rebuildSearch();entity=resolveSelection(route);renderContext();if($("library-search").value)search();}).catch(e=>{console.debug(e);$('context').textContent='部分资源索引读取失败，请刷新重试。';});

GTWikiCatalog.load().then(c=>{wikiCatalog=c;wikiEntities=c.heroes.map(h=>({id:h.id,name:h.name,aliases:[...h.aliases,h.shortName,h.englishName],wiki:{hero:h.id}}));rebuildSearch();entity=resolveSelection(route);renderContext();if($('library-search').value)search();}).catch(e=>console.debug('角色图鉴索引读取失败',e));

loadCatalog().then(c=>{audioEntities=catalogEntities(c);rebuildSearch();entity=resolveSelection(route);renderContext();if($('library-search').value)search();}).catch(e=>console.debug('音频目录读取失败',e));
