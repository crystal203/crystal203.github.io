// Timeline UI is parked for migration; keep events-panel.js and timeline-editor.js reusable.

import {loadCore} from '../../core/api.js?v=live-stage';

const stagePick=new URLSearchParams(location.search).get('kind')==='mmd-stage';
const $=id=>document.getElementById(id),base=new URL('../../resources/map/',location.href);
// Panel visibility belongs to the map workspace, including the desktop directory.
const narrowLayout=matchMedia('(max-width:760px)');
function syncDirectory(){const open=narrowLayout.matches?document.body.classList.contains('menu-open'):!document.body.classList.contains('directory-collapsed');$('menu').setAttribute('aria-expanded',String(open));}
function showTools(){ $('operation-panel').open=true; }
$('menu').onclick=()=>{document.body.classList.toggle(narrowLayout.matches?'menu-open':'directory-collapsed');syncDirectory();};
narrowLayout.addEventListener('change',syncDirectory);syncDirectory();
for(const [button,panel] of [['toggle-tools','operation-panel'],['toggle-timeline','scene-panel']]){const dock=$(panel),toggle=$(button);toggle.onclick=()=>dock.open=!dock.open;dock.addEventListener('toggle',()=>toggle.setAttribute('aria-expanded',String(dock.open)));}
$('timeline-side-tools').addEventListener('timeline-workflow',showTools);
let mapCore,catalog,nativeAnimators,itemMetadata,pickupAssets,effectManifest,stateManifest,vertexFormats,sortingLayers,runtime,worker,selected=null,generation=0,disposed=false,controller;
// Temporary editor data belongs to this workspace, not to the render scene.
const savedWorkspace=new URLSearchParams(location.search).has('video')?null:GTBridge.workspace.get('map-edits');const editSessions=new Map(savedWorkspace?.sessions||[]),editedMaps=new Set(savedWorkspace?.edited||[]);let loadedMapId=null,clipboard=GTBridge.clipboard.read(),pasting=false;
function stashEdits(){if(loadedMapId){const state=runtime.getState();if(state.edited||state.history.undo||state.history.redo)editSessions.set(loadedMapId,runtime.captureEdits());else editSessions.delete(loadedMapId);}if(!new URLSearchParams(location.search).has('video'))GTBridge.workspace.set('map-edits',{sessions:[...editSessions],edited:[...editedMaps]});}
function syncEditUI(){
 const ready=$('stage').dataset.ready==='true'&&!modelExporting,items=runtime?.getSelection()||[];
 $('capture-mmd-stage').disabled=!ready;
 $('copy-tiles').disabled=!ready||!items.length||items.some(t=>!!t.character!==!!items[0]?.character)||pasting;
 $('paste-tiles').disabled=!ready||!clipboard||pasting;$('delete-tiles').disabled=!ready||!items.length||pasting;
 $('reset-all-tiles').disabled=!ready||!editedMaps.has(selected?.id)||pasting;
 $('clipboard-status').textContent=clipboard?(clipboard.kind==='characters'?'人物 × '+clipboard.characters.length:'图块 × '+clipboard.tiles.length):'';
 $('map-edit-status').textContent=editedMaps.has(selected?.id)?'已编辑':'';
}
function markEdited(id,edited){if(!id)return;const before=editedMaps.has(id);if(edited)editedMaps.add(id);else editedMaps.delete(id);if(before!==edited){for(const row of $('maps').querySelectorAll('[data-map]'))if(row.dataset.map===id){row.classList.toggle('map-edited',edited);row.querySelector('.edited-badge')?.remove();if(edited){const badge=document.createElement('span');badge.className='edited-badge';badge.textContent='已编辑';row.querySelector('strong').append(badge);}}}syncEditUI();}
function copyTiles(){if(!runtime||pasting||$('stage').dataset.ready!=='true')return;try{clipboard=runtime.copySelection();GTBridge.clipboard.write(clipboard);$('edit-status').textContent='已复制';syncEditUI();}catch(e){$('edit-status').textContent=e.message;}}
async function pasteTiles(){if(!runtime||pasting||$('stage').dataset.ready!=='true')return;const token=generation;pasting=true;syncEditUI();try{const count=await runtime.pasteSelection(clipboard);if(token===generation){$('edit-status').textContent='已粘贴 '+count+(clipboard.kind==='characters'?' 个人物':' 个图块');renderLayers();}}catch(e){if(e.name!=='AbortError'&&token===generation)$('edit-status').textContent=e.message;}finally{pasting=false;syncEditUI();}}
function renderLayers(){$('layers').replaceChildren(...runtime.getState().layers.map(l=>{const label=document.createElement('label'),input=document.createElement('input');input.type='checkbox';input.checked=l.visible;input.onchange=()=>runtime.setLayer(l.name,input.checked);label.append(input,l.name+' ('+l.count+')');return label;}));}
$('copy-tiles').onclick=copyTiles;$('paste-tiles').onclick=pasteTiles;$('delete-tiles').onclick=()=>{if($('stage').dataset.ready==='true')runtime?.deleteSelection();};
try{$('load-characters').checked=localStorage.getItem('gtmap.load-characters.v1')!=='false';}catch{}
if(new URLSearchParams(location.search).has('video'))$('load-characters').checked=new URLSearchParams(location.search).get('characters')!=='0';
$('load-characters').onchange=()=>{try{localStorage.setItem('gtmap.load-characters.v1',String($('load-characters').checked));}catch{}};
$('load-map-characters').onclick=async()=>{const token=generation;try{$('load-map-characters').disabled=true;await runtime.loadCharacters();if(token===generation)update(runtime.getState());}catch(e){if(e.name!=='AbortError'&&token===generation)message(e.message,true);}finally{if(token===generation)$('load-map-characters').disabled=false;}};
const pending=new Map(),packPromises=new Map(),effectPromises=new Map();let requestId=0;
const url=p=>new URL(p,base);
async function json(p,options){const r=await GTResources.fetch(url(p),options);if(!r.ok)throw new Error('资源读取失败：'+r.status);return p.endsWith('.gz')?new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).json():r.json();}
function message(text,error=false){$('message').textContent=text;$('message').hidden=!text;$('retry').hidden=!error;}
let directory,lastListKey=null,listGeneration=0;
let scrollPositions;try{scrollPositions=new Map(JSON.parse(sessionStorage.getItem('gtmap.directory-scroll.v1')||'[]'));}catch{scrollPositions=new Map();}
function rememberScroll(){if(lastListKey!==null){scrollPositions.set(lastListKey,$('maps').scrollTop);try{sessionStorage.setItem('gtmap.directory-scroll.v1',JSON.stringify([...scrollPositions]));}catch{}}}
$('maps').addEventListener('scroll',rememberScroll,{passive:true});
function notifySelection(){if(selected)GTBridge.selection({map:selected.id,category:$('category').value,...(stagePick?{kind:'mmd-stage'}:{})});}
function chooseCategory(value){rememberScroll();$('category').value=value;renderList();notifySelection();}
function renderList(){
 rememberScroll();
 const q=$('search').value.trim().toLowerCase(),cat=$('category').value,key=JSON.stringify([cat,q]),token=++listGeneration;
 const isRoot=cat==='categories';$('back-category').hidden=isRoot;$('back-category').textContent='‹ 返回';
 $('category-title').textContent=isRoot?'选择分类':cat==='all'?'全部地图':directory.path(cat).map(n=>n.label).join(' › ');
 $('category-title').title=$('category-title').textContent;$('maps').setAttribute('aria-label',isRoot?'地图分类':'地图目录');
 const available=catalog.maps.filter(m=>directory.contains(cat,m)&&directory.matches(m,q));
 const folders=directory.children(cat).map(n=>({node:n,maps:available.filter(m=>directory.contains(n.id,m))})).filter(g=>g.maps.length);
 const rows=[],fragment=document.createDocumentFragment();let section=null;
 for(const {node:n,maps} of GTFavorites.order(folders,g=>['map/category',g.node.id])){
  const nextSection=GTFavorites.has('map/category',n.id)?'已收藏':n.section;
  if(isRoot&&nextSection!==section){section=nextSection;const h=document.createElement('p');h.className='directory-section';h.textContent=section;fragment.append(h);}
  const b=document.createElement('button');b.className='category-card';b.dataset.category=n.id;
  const title=document.createElement('strong'),small=document.createElement('small');title.textContent=n.label;
  const count=directory.children(n.id).filter(child=>maps.some(m=>directory.contains(child.id,m))).length;small.textContent=(count?count+' 个子目录 · ':'')+maps.length+' 张地图';
  b.append(title,small);b.onclick=()=>chooseCategory(n.id);fragment.append(GTFavorites.row(b,'map/category',n.id,n.label));
 }
 const list=cat==='all'?available:available.filter(m=>m.category===cat);
 const variantOrder={'':0,'通道':1,'支线':2,'噩梦':3,'地狱':4,'活动裂痕':5};list.sort((a,b)=>(variantOrder[a.variant]||0)-(variantOrder[b.variant]||0)||a.stageOrder-b.stageOrder||a.id.localeCompare(b.id,undefined,{numeric:true}));
 for(const m of GTFavorites.order(list,m=>['map/map',m.id])){const b=document.createElement('button');b.dataset.map=m.id;b.setAttribute('aria-current',String(m===selected));
  const title=document.createElement('strong'),small=document.createElement('small');title.textContent=m.title||m.name;if(editedMaps.has(m.id)){b.classList.add('map-edited');const badge=document.createElement('span');badge.className='edited-badge';badge.textContent='已编辑';title.append(badge);}
  small.textContent=(m.title!==m.id?m.id+' · ':'')+(m.status==='unavailable'?'源文件无法解码':(m.variant?m.variant+' · ':'')+m.tiles.toLocaleString()+' 图块');
  b.append(title,small);b.onclick=()=>selectMap(m);fragment.append(GTFavorites.row(b,'map/map',m.id,m.title||m.name));rows.push(m);
 }
 if(!fragment.children.length){const empty=document.createElement('p');empty.className='empty-list';empty.textContent='没有匹配的地图或分类';fragment.append(empty);}
 $('maps').replaceChildren(fragment);lastListKey=key;$('maps').scrollTop=scrollPositions.get(key)||0;
 requestAnimationFrame(()=>{if(token===listGeneration)$('maps').scrollTop=scrollPositions.get(key)||0;});
 $('count').textContent=(folders.length?folders.length+' 个目录 · ':'')+available.length+' 张地图';
}
function decode(buffer,name){return new Promise((resolve,reject)=>{const id=++requestId;pending.set(id,{resolve,reject});worker.postMessage({id,buffer,name},[buffer]);});}
async function selectMap(item,file=null){if(modelExporting)return;if(disposed)return;if(loadedMapId){const state=runtime.getState();if(state.edited||state.history.undo||state.history.redo)editSessions.set(loadedMapId,runtime.captureEdits());else editSessions.delete(loadedMapId);loadedMapId=null;}const token=++generation;controller?.abort();controller=new AbortController();const signal=controller.signal;selected=item;$('quality-panel').hidden=true;$('stage').dataset.ready='false';syncEditUI();$('export-model').disabled=true;renderList();$('current-map').textContent=(item.title&&item.title!==item.id?item.title+' · ':'')+item.id;document.body.classList.remove('menu-open');syncDirectory();$('inspector').hidden=true;message('正在解码 '+item.name+'…');notifySelection();
 try{if(item.status==='unavailable'){runtime.clear();$('layers').replaceChildren();$('quality').textContent='';throw new Error(item.reason);}const bytes=file?await file.arrayBuffer():await GTResources.fetch(url(item.file),{signal}).then(r=>{if(!r.ok)throw new Error('地图读取失败：'+r.status);return r.arrayBuffer();});const doc=await decode(bytes,item.id);if(token!==generation||disposed)return;if(doc.sha256!==item.sha256)throw new Error('地图内容与目录资源校验值不符');if(!packPromises.has(item.pack)){if(packPromises.size>=2)packPromises.delete(packPromises.keys().next().value);packPromises.set(item.pack,json(item.pack).catch(e=>{packPromises.delete(item.pack);throw e;}));}const pack=await packPromises.get(item.pack);if(token!==generation||disposed)return;message('正在加载图块和贴图…');const effects={},states={};await Promise.all(doc.tilesets.flatMap(set=>[[effectManifest,effects],[stateManifest,states]].map(async ([manifest,target])=>{const path=manifest.sets[set.name];if(!path)return;if(!effectPromises.has(path)){if(effectPromises.size>=4)effectPromises.delete(effectPromises.keys().next().value);effectPromises.set(path,json(path).catch(e=>{effectPromises.delete(path);throw e;}));}target[set.name]=await effectPromises.get(path);})));if(token!==generation||disposed)return;await runtime.loadAssets(mapCore.assetsForMap({...pack,itemMetadata,vertexFormats,sortingLayers,environment:{...pack.environment,pickups:pickupAssets,animators:nativeAnimators,effects,states}},doc),p=>GTResources.image(url(p),{signal}));if(token!==generation||disposed)return;const result=await runtime.build(doc,{loadCharacters:$('load-characters').checked});if(token!==generation||disposed)return;if(editSessions.has(item.id))await runtime.restoreEdits(editSessions.get(item.id));if(token!==generation||disposed)return;loadedMapId=item.id;$('environment').disabled=!(result.cloudParticles||result.nativeParticleInstances);$('environment').title=result.cloudParticles||result.nativeParticleInstances?'显示此地图已接入的粒子特效':'此地图没有已接入的粒子发射器';runtime.setCharacters($('characters').checked);runtime.setCharactersPlaying($('characters-playing').checked);runtime.setCharacterShadows($('character-shadows').checked);runtime.setCollectibles($('collectibles').checked);runtime.setSelectionOutline($('selection-outline').checked);runtime.setEvents($('events').checked);runtime.setEnvironment($('environment').checked);runtime.setBrightness(Number($('brightness').value));renderLayers();$('quality').textContent=[item.preview?.missingDependencies?.length?'源文件缺少 '+item.preview.missingDependencies.length+' 个资源依赖。':'',item.preview?.missingTemplates?'源资源缺少 '+item.preview.missingTemplates+' 类图块。':'',result.characters?.failed?.length?'有 '+result.characters.failed.length+' 个人物未能关联资源，可在人物列表中查看。':'',result.emptyTiles?result.emptyTiles+' 条空挂点、缺失图块或动态元素未显示。':''].filter(Boolean).join(' ');$('quality-panel').hidden=!$('quality').textContent;$('stage').dataset.map=item.id;$('stage').dataset.ready='true';update(runtime.getState());syncEditUI();$('export-model').disabled=false;$('stage').dataset.summary=JSON.stringify(result);message(result.renderedTiles?'':'地图已解码；此图没有可显示的静态模型。');}
 catch(e){if(token===generation&&!disposed&&e.name!=='AbortError'){message(e.message,item.status!=='unavailable');$('stage').dataset.ready='false';}}
}
function update(state){window.GTMapVideo?.changed?.(state);markEdited(loadedMapId,state.edited);$('zoom').textContent=(state.zoom<.01?(state.zoom*100).toFixed(2):state.zoom<.1?(state.zoom*100).toFixed(1):Math.round(state.zoom*100))+'%';$('unity').checked=state.unityView;$('view-oblique').setAttribute('aria-pressed',String(state.oblique));$('view-top').setAttribute('aria-pressed',String(!state.oblique));$('stats').textContent=state.visibleTiles.toLocaleString()+' 图块'+(state.characters?.total?' · '+state.characters.ready+'/'+state.characters.total+' 人物':'');$('undo-edit').disabled=modelExporting||$('stage').dataset.ready!=='true'||!state.history?.undo;$('redo-edit').disabled=modelExporting||$('stage').dataset.ready!=='true'||!state.history?.redo;updateHiddenPanel(state.hidden||[]);updateCharacterList();}
const itemAtlasPromises=new Map();
function itemIcon(id){
 const item=itemMetadata?.items[String(id)],sprite=item?.sprite?.default,atlas=item?.atlas||'items';if(!sprite)return null;
 const canvas=document.createElement('canvas');canvas.className='item-icon';canvas.width=canvas.height=48;canvas.title=sprite;canvas.setAttribute('role','img');canvas.setAttribute('aria-label',itemMetadata.items[String(id)].name);
 if(!itemAtlasPromises.has(atlas))itemAtlasPromises.set(atlas,Promise.all([GTResources.fetch(new URL('../../gtatlas/assets/'+atlas+'.json',location.href)).then(r=>{if(!r.ok)throw Error(r.status);return r.json();}),GTResources.image(new URL('../../gtatlas/assets/'+atlas+'.png',location.href))]).then(([data,img])=>({regions:GTAtlasCore.parse(data,img),img})));
 itemAtlasPromises.get(atlas).then(({regions,img})=>{const region=regions.find(r=>r.name===sprite);if(!region){canvas.remove();return;}const scale=40/Math.max(region.w,region.h),ctx=canvas.getContext('2d');ctx.translate((48-region.w*scale)/2,(48-region.h*scale)/2);GTAtlasCore.draw(ctx,img,region,region.w*scale,region.h*scale);}).catch(()=>canvas.remove());
 return canvas;
}
function updateItemInfo(t){const info=t?.item,panel=$('item-info');panel.replaceChildren();panel.hidden=!info?.kind&&!info?.hiddenStar;if(panel.hidden)return;const title=document.createElement('h4');title.textContent=info.kind==='chest'?'宝箱内容':info.kind==='star'?'星片':info.kind==='coin'?'紫币':'物品';panel.append(title);const handle=document.createElement('p');handle.textContent=info.handle+(info.hidden?' · 初始隐藏':'');panel.append(handle);for(const r of info.rewards){const row=document.createElement('p');row.className='item-reward';const icon=itemIcon(r.ItemSpecId);if(icon)row.append(icon);const label=document.createElement('span');label.textContent=r.name+' · ID '+(r.ItemSpecId??'未提供')+' × '+(r.Amount??1)+(r.Level!==undefined&&r.Level!==null?' · Lv'+(Number(r.Level)+1):'')+(r.Weight!==undefined?' · 权重 '+r.Weight:'');row.append(label);panel.append(row);}if(info.kind==='chest'&&!info.rewards.length){const row=document.createElement('p');row.textContent='暂无奖励数据。';panel.append(row);}if(info.hiddenStar){const row=document.createElement('p');row.textContent='内藏星片：'+info.hiddenStar;panel.append(row);}}
function inspect(t){updateItemInfo(t);$('inspector').hidden=!runtime.getSelection().length;if(!t||runtime.getSelection().length>1)return;const live=runtime.getSelection()[0];$('tile-name').textContent=t.name;$('tile-info').replaceChildren();for(const [k,v] of [['图层',t.layer],['坐标',live.position.map(v=>Number(v.toFixed(3))).join(', ')],['旋转（Y）',live.rotation+'°'],['缩放',live.scale.map(v=>Number(v.toFixed(3))).join(', ')],['网格',t.mesh],['材质',t.material],['Shader',t.shader]].filter(([,v])=>v!==undefined&&v!==null&&v!=='')){const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=k;dd.textContent=v;$('tile-info').append(dt,dd);}$('tile-props').textContent=t.properties?.length?JSON.stringify(t.properties,(k,v)=>k==='raw'?`保留 ${v.length} 字节`:v,2):'没有附加属性';}
$('search').oninput=()=>catalog&&renderList();$('category').onchange=()=>{if(catalog){renderList();notifySelection();}};$('back-category').onclick=()=>chooseCategory(directory.nodes.get($('category').value)?.parent||'categories');$('retry').onclick=()=>selected?selectMap(selected):boot();$('close-inspector').onclick=()=>{runtime?.clearSelection();$('inspector').hidden=true;};
$('zoom').onclick=()=>runtime?.actualSize();$('fit').onclick=()=>runtime?.fit();$('plus').onclick=()=>runtime?.zoom(1.4);$('minus').onclick=()=>runtime?.zoom(1/1.4);$('view-oblique').onclick=()=>runtime?.setView('oblique');$('view-top').onclick=()=>runtime?.setView('top');$('unity').onchange=()=>runtime?.setUnity($('unity').checked);$('environment').onchange=()=>runtime?.setEnvironment($('environment').checked);$('events').onchange=()=>runtime?.setEvents($('events').checked);$('brightness').oninput=()=>runtime?.setBrightness(Number($('brightness').value));$('open-file').onclick=()=>{$('file').value='';$('file').click();};$('file').onchange=()=>{const file=$('file').files[0];if(!file)return;const id=file.name.replace(/\.[^.]+$/,'');const item=catalog?.maps.find(m=>m.id===id);if(item)selectMap(item,file);else message('此文件尚未收录在地图目录中，暂未配备对应资源。',true);};

addEventListener('gt-dispose',()=>{stashEdits();disposed=true;++generation;controller?.abort();worker?.terminate();for(const p of pending.values())p.reject(new Error('Preview disposed'));pending.clear();packPromises.clear();effectPromises.clear();runtime?.dispose();});
let inspectedSelection='';
function updateSelection(items){syncEditUI();const key=items.map(t=>t.id).join('|'),changed=key!==inspectedSelection;inspectedSelection=key;if(items.length)showTools();updateCharacterControls();updateGimmickControls();if(items.length!==1)updateItemInfo(null);$('inspector').hidden=!items.length;$('selection-count').textContent='已选 '+items.length+' 个图块'+(items.some(t=>!t.visible)?'（含隐藏图块）':'');$('tile-edit').hidden=!items.length;if(items.length>1){$('tile-name').textContent=items.length+' 个图块';$('tile-info').replaceChildren();$('tile-props').textContent=items.map(t=>t.name).join('\n');}else if(items.length===1){inspect(items[0]);}if(changed&&items.length)requestAnimationFrame(()=>{if(!$('inspector').hidden)$('inspector').scrollIntoView({block:'start'});}); }

function updateGimmickControls(){
 const controls=runtime?.getGimmickControls();$('gimmick-controls').hidden=!controls;$('gimmick-count').textContent=controls?.count>1?'（共 '+controls.count+' 个）':'';$('gimmick-groups').replaceChildren();$('gimmick-nodes').replaceChildren();if(!controls)return;
 for(const group of controls.groups){const row=document.createElement('div'),label=document.createElement('label'),select=document.createElement('select'),replay=document.createElement('button');row.className='gimmick-row';label.textContent=group.name;select.setAttribute('aria-label',group.name+' 状态');for(const option of group.options)select.add(new Option(option.label,option.value));if(group.value==='__mixed')select.add(new Option('多个状态','__mixed'));select.value=group.value;select.onchange=()=>runtime.setGimmickState(group.id,select.value,$('gimmick-still').checked);replay.textContent='重播';replay.onclick=()=>runtime.setGimmickState(group.id,select.value,false);label.append(select);row.append(label,replay);$('gimmick-groups').append(row);}
 for(const node of controls.nodes){const label=document.createElement('label'),input=document.createElement('input');input.type='checkbox';input.checked=!!node.checked;input.indeterminate=node.checked===null;input.onchange=()=>runtime.setGimmickState('node:'+node.id,input.checked);label.append(input,node.name);$('gimmick-nodes').append(label);}
 $('gimmick-branches').hidden=!controls.nodes.length;$('gimmick-animation-option').hidden=!controls.groups.length;
}

function edit(changes){try{runtime?.editSelection(changes);$('edit-message').textContent='已更新临时展示';}catch(e){$('edit-message').textContent=e.message;}}
for(const action of ['move','rotate','scale'])$(action+'-tiles').onclick=()=>{const input=['x','y','z'].map(k=>$(action+'-'+k));if(input.some(i=>i.value.trim()===''||!i.checkValidity())){$('edit-message').textContent='请填写有效数值';return;}edit({[action]:input.map(i=>Number(i.value))});};
function transformMode(mode){runtime?.setTransformMode(mode);document.querySelectorAll('[data-transform]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.transform===mode)));}
for(const b of document.querySelectorAll('[data-transform]'))b.onclick=()=>transformMode(b.dataset.transform);
$('transform-snap').onchange=()=>runtime?.setTransformSnap($('transform-snap').checked);
$('collectibles').onchange=()=>runtime?.setCollectibles($('collectibles').checked);
$('selection-outline').onchange=()=>runtime?.setSelectionOutline($('selection-outline').checked);

$('hide-tiles').onclick=()=>edit({visible:false});$('show-tiles').onclick=()=>edit({visible:true});$('reset-tiles').onclick=()=>runtime?.resetEdits();$('reset-all-tiles').onclick=()=>runtime?.resetEdits(true);
let hiddenObjects=[],hiddenKey='',characterListKey='';const hiddenChecks=new Set();
function updateHiddenPanel(rows){hiddenObjects=rows;const key=JSON.stringify(rows);if(key===hiddenKey)return;hiddenKey=key;const ids=new Set(rows.map(r=>r.id));for(const id of hiddenChecks)if(!ids.has(id))hiddenChecks.delete(id);$('hidden-count').textContent=rows.length;renderHiddenList();}
function renderHiddenList(){const q=$('hidden-search').value.trim().toLowerCase(),rows=hiddenObjects.filter(r=>(r.name+' '+r.layer+' '+r.position.join(',')).toLowerCase().includes(q));$('hidden-list').replaceChildren(...rows.map(r=>{const label=document.createElement('label'),input=document.createElement('input'),text=document.createElement('span');input.type='checkbox';input.dataset.hiddenId=r.id;input.checked=hiddenChecks.has(r.id);input.onchange=()=>input.checked?hiddenChecks.add(r.id):hiddenChecks.delete(r.id);text.textContent=r.name+' · '+r.layer+' · '+r.position.map(v=>Number(v.toFixed(2))).join(', ');label.append(input,text);return label;}));$('hidden-select-all').disabled=!rows.length;if(!rows.length){const empty=document.createElement('p');empty.className='panel-empty';empty.textContent=q?'未找到物块':'暂无隐藏物块';$('hidden-list').append(empty);}$('restore-hidden-selected').disabled=!hiddenObjects.length;}
$('hidden-search').oninput=renderHiddenList;$('hidden-select-all').onclick=()=>{for(const input of $('hidden-list').querySelectorAll('input')){input.checked=true;hiddenChecks.add(input.dataset.hiddenId);}};$('restore-hidden-selected').onclick=()=>runtime?.restoreHidden([...hiddenChecks]);
function updateCharacterList(){
 if(!runtime)return;
 const inventory=runtime.getDiagnostics().characters;$('load-map-characters').hidden=!inventory.deferred;$('load-map-characters').disabled=inventory.loading;
 $('character-inventory').textContent=inventory.deferred?'未载入 · '+inventory.total+' 人物':'已载入 '+inventory.ready+' / '+inventory.total+(inventory.failed.length?' · 缺资源 '+inventory.failed.length:'')+(inventory.unrecognized.length?' · 无法读取 '+inventory.unrecognized.length:'')+(inventory.partial?' · 部分载入 '+inventory.partial:'');
 const rows=runtime.getCharacters(),q=$('character-search').value.trim().toLowerCase(),key=JSON.stringify([rows,q]);if(key===characterListKey)return;characterListKey=key;$('character-count').textContent=rows.length;
 const scope='map/character/'+selected.id,matches=GTFavorites.order(rows.filter(r=>GTAliases.matches(scope,r.handle||r.id,q,r.name+' '+r.id+' '+r.handle+' '+r.resource)),r=>[scope,r.handle||r.id]);
 const list=$('character-list');list.replaceChildren(...matches.map(r=>{const b=document.createElement('button'),name=document.createElement('span');name.className='character-row-name';name.textContent=r.name||r.handle||r.id;b.title=[r.name,r.handle,r.resource].filter(Boolean).join(' · ');b.append(name);const detail=[r.handle&&r.handle!==r.name?r.handle:'',r.status==='ready'?'':r.status==='loading'?'载入中':r.error||'资源缺失'].filter(Boolean).join(' · ');if(detail){const text=document.createElement('span');text.className='character-row-detail';text.textContent=detail;b.append(text);}b.onclick=()=>{runtime.selectTiles([r.tileId]);runtime.focusSelection();};return GTFavorites.row(b,scope,r.handle||r.id,r.name);}));
 if(!matches.length){const empty=document.createElement('p');empty.className='panel-empty';empty.textContent=q?'未找到人物':inventory.deferred?'载入后查看人物':'暂无人物';list.append(empty);}
}
$('character-ground-depth').onchange=()=>runtime?.setCharacterState({groundDepth:$('character-ground-depth').checked});
$('character-search').oninput=()=>{characterListKey='';updateCharacterList();};
function fillCharacterSelect(id,names,value,empty=false){const select=$(id);select.replaceChildren();if(empty)select.add(new Option('无',''));for(const name of names)select.add(new Option(name,name));if(value&&!names.includes(value))select.add(new Option(value,value));select.value=value||'';}
function updateCharacterControls(){const c=runtime?.getCharacterControls();$('character-controls').hidden=!c;if(!c)return;const status=$('character-status');status.textContent=c.error||c.warning||'';status.hidden=!status.textContent;$('character-controls').title=[c.id,c.handle].filter(Boolean).join(' · ');const s=c.settings;$('character-resource').value=s.resource;$('character-direction').value=s.direction;fillCharacterSelect('character-skin',c.skins,s.skin||c.skins.find(n=>n==='default')||c.skins.at(-1));fillCharacterSelect('character-action',c.actions,GTEquipment.actionKey(c.actual||s.animation));fillCharacterSelect('character-expression',c.expressions,s.expression,true);fillCharacterSelect('character-sub',c.subs,s.sub==='idle'?c.subs.find(n=>n==='[sub]idle_'+c.variant)||'':s.sub,true);fillCharacterSelect('character-slot',[...new Set(c.slots)],c.slots[0]);$('character-speed').value=s.speed;$('character-playing').checked=s.playing;$('character-ground-depth').checked=s.groundDepth!==false;$('character-shadow').checked=s.shadow!==false;$('character-shadow-alpha').value=s.shadowAlpha??1;$('character-shadow-scale').value=s.shadowScale??1;}
for(const [id,key] of [['character-direction','direction'],['character-skin','skin'],['character-action','animation'],['character-expression','expression'],['character-sub','sub']])$(id).onchange=()=>runtime?.setCharacterState({[key]:$(id).value});
$('apply-character-resource').onclick=()=>{const resource=$('character-resource').value.trim();if(resource)runtime?.setCharacterState({resource});};$('character-speed').onchange=()=>{const value=Number($('character-speed').value);if(Number.isFinite(value)&&value>=0&&value<=5)runtime?.setCharacterState({speed:value});};$('character-playing').onchange=()=>runtime?.setCharacterState({playing:$('character-playing').checked});$('character-replay').onclick=()=>runtime?.setCharacterState({animation:$('character-action').value});$('character-equip').onclick=()=>{const id=Number($('character-item').value),slot=$('character-slot').value;if(slot&&Number.isInteger(id)&&id>=0)runtime?.setCharacterState({equipment:{[slot]:id}});};
$('characters').onchange=()=>runtime?.setCharacters($('characters').checked);$('characters-playing').onchange=()=>runtime?.setCharactersPlaying($('characters-playing').checked);
$('undo-edit').onclick=()=>runtime?.undo();$('redo-edit').onclick=()=>runtime?.redo();addEventListener('keydown',e=>{
 if(e.defaultPrevented||e.isComposing||e.repeat||e.target.closest('input,select,textarea,[contenteditable]:not([contenteditable="false"])')||modelExporting||pasting||$('stage').dataset.ready!=='true')return;
 const key=e.key.toLowerCase(),command=e.ctrlKey||e.metaKey;let action;if(runtime?.events.state().walking&&key!=='escape'&&!(command&&['z','y'].includes(key)))return;
 if(command&&!e.altKey){action=key==='c'&&runtime.getSelection().length?copyTiles:key==='v'&&clipboard?pasteTiles:key==='z'?()=>e.shiftKey?runtime.redo():runtime.undo():key==='y'?()=>runtime.redo():null;}
 else if(!command&&!e.altKey){const mode={q:'select',w:'translate',e:'rotate',r:'scale'}[key];action=mode?()=>transformMode(mode):key==='h'?()=>edit({visible:e.shiftKey}):key==='delete'?()=>runtime.deleteSelection():key==='f'?()=>runtime.fit():key==='escape'?()=>{runtime.events.walk(false);runtime.events.picking=false;runtime.events.notify();runtime.clearSelection();$('inspector').hidden=true;document.body.classList.remove('menu-open');syncDirectory();}:null;}
 if(action){e.preventDefault();action();}
});
let modelAbort=null,modelExporting=false;
$('capture-mmd-stage').hidden=!stagePick;
$('capture-mmd-stage').onclick=()=>{
 if(!stagePick||modelExporting||!runtime||$('stage').dataset.ready!=='true')return;
 const {id,title,name}=selected,status=$('mmd-capture-status');
 status.hidden=true;
 try{
  const snapshot=runtime.captureStage({
   characters:$('characters').checked,characterShadows:$('character-shadows').checked,
   charactersLoaded:!runtime.getState().characters.deferred,
   effects:$('environment').checked,collectibles:$('collectibles').checked,brightness:Number($('brightness').value)
  });
  GTBridge.workspace.set('mmd-stage',{map:id,title:title||name,category:$('category').value,snapshot});
  GTBridge.navigate('mmd',{}, {kind:'mmd-stage'});
 }catch(error){status.textContent=error.message;status.hidden=false;}
};
$('cancel-model').onclick=()=>modelAbort?.abort();
$('export-model').onclick=async()=>{
 if(modelExporting||!runtime||$('stage').dataset.ready!=='true')return;
 modelExporting=true;modelAbort=new AbortController();const token=generation;
 const locked=[...document.querySelectorAll('button,input,select')].filter(el=>!el.disabled&&el.id!=='cancel-model');locked.forEach(el=>el.disabled=true);$('cancel-model').hidden=false;$('model-progress').hidden=false;
 try{const result=await runtime.export({format:$('model-format').value,selectionOnly:$('model-scope').value==='selection',effects:$('model-effects').checked,quality:Number($('model-quality').value),time:Number($('model-time').value),signal:modelAbort.signal,onProgress:(p,text)=>{$('model-progress').value=p;$('model-status').textContent=text;}});if(token!==generation||disposed)return;const {offerDownload}=await import('../../core/export-utils.js');offerDownload($('model-download'),result.blob,result.name);$('model-status').textContent=`已导出 ${result.metadata.instances.toLocaleString()} 个网格实例，${result.metadata.meshes} 种烘焙材质`+(result.metadata.skipped?`；跳过 ${result.metadata.skipped} 个旧式材质实例`:'');}
 catch(e){$('model-status').textContent=e.name==='AbortError'?'已取消':e.message;}
 finally{modelExporting=false;modelAbort=null;locked.forEach(el=>el.disabled=false);$('cancel-model').hidden=true;$('model-progress').hidden=true;}
};
addEventListener('gt-dispose',()=>modelAbort?.abort());

async function boot(){try{const [core,data,animations,effects,states,formats,sorting,itemData]=await Promise.all([loadCore('map'),GTMapCatalog.load(),json('native-animations.json'),json('native-effects.json'),json('native-states.json'),json('vertex-formats.json'),json('sorting-layers.json'),json('item-metadata.json.gz')]);itemMetadata=itemData;nativeAnimators=animations;effectManifest=effects;stateManifest=states;pickupAssets=await json(states.sets.__pickup_star_piece);vertexFormats=formats;sortingLayers=sorting.layers;if(disposed)return;catalog=data;mapCore=core;runtime?.dispose();runtime=new core.MapRuntime($('stage'),{onChange:update,onPick:inspect,onSelection:updateSelection});const workerURL=new URL('../../gtmap/worker.js',import.meta.url);workerURL.searchParams.set('gtv',globalThis.GT_CACHE_VERSION||'characters-v1');worker=new Worker(workerURL,{type:'module'});worker.onmessage=({data})=>{const p=pending.get(data.id);if(!p)return;pending.delete(data.id);data.error?p.reject(new Error(data.error)):p.resolve(data.map);};worker.onerror=()=>{for(const p of pending.values())p.reject(new Error('地图解码 Worker 无法启动'));pending.clear();};directory=GTMapCatalog.navigation(catalog);for(const n of directory.ordered)$('category').add(new Option('　'.repeat(directory.path(n.id).length-1)+n.label,n.id));const params=new URLSearchParams(location.search),id=params.get('map'),item=catalog.maps.find(m=>m.id===id)||catalog.maps.find(m=>m.id==='afterworld_1_1')||catalog.maps[0];$('category').value=directory.resolve(params.get('category')||'categories',item);renderList();await selectMap(item);const stage=stagePick&&GTBridge.workspace.get('mmd-stage');if(stage?.map===item.id&&stage.snapshot?.view&&$('stage').dataset.ready==='true')runtime.restoreStageView(stage.snapshot.view);}catch(e){if(!disposed)message(e.message,true);}}
boot();

$('character-shadows').onchange=()=>runtime?.setCharacterShadows($('character-shadows').checked);$('character-shadow').onchange=()=>runtime?.setCharacterState({shadow:$('character-shadow').checked});$('character-shadow-alpha').oninput=()=>runtime?.setCharacterState({shadowAlpha:Number($('character-shadow-alpha').value)});$('character-shadow-scale').onchange=()=>{const value=Number($('character-shadow-scale').value);if(Number.isFinite(value)&&value>=.1&&value<=5)runtime?.setCharacterState({shadowScale:value});};

// Embedded shot editing preserves GTMap's complete tool set and clipboard.
if(new URLSearchParams(location.search).has('video')){
 document.body.classList.add('video-editor');
 const style=document.createElement('style');style.textContent='body.video-editor #sidebar,body.video-editor #menu,body.video-editor .map-file-actions,body.video-editor #model-export,body.video-editor #capture-mmd-stage{display:none!important}body.video-editor main{grid-template-columns:minmax(0,1fr)}';document.head.append(style);
 let videoActors=[];
 let videoReady=false,videoEditSignature='';
 window.GTMapVideo={
  changed(state){if(!videoReady)return;const signature=JSON.stringify([state.history,state.edited]);if(signature===videoEditSignature)return;videoEditSignature=signature;parent.postMessage({channel:'gt-video-editor',type:'changed'},location.origin);},
  async restore(edits,loadCharacters,actors=[]){if(loadCharacters)await runtime.loadCharacters();if(edits)await runtime.restoreEdits(structuredClone(edits));videoActors=structuredClone(actors);for(const actor of videoActors){const r=await runtime.createActor({...actor,handle:actor.id});if(actor.rotation)runtime.setWorldRotation(r,actor.rotation);if(actor.scale)runtime.setWorldScale(r,actor.scale);if(actor.visible===false)runtime.setWorldVisible(r,false);}videoEditSignature=JSON.stringify([runtime.getState().history,runtime.getState().edited]);videoReady=true;update(runtime.getState());},
  capture(){const removed=new Set();for(const actor of videoActors){const r=runtime.getWorldRecords().find(r=>r.tile.character?.handle===actor.id);if(!r){removed.add(actor.id);continue;}Object.assign(actor,{position:[r.position.x,r.position.y,-r.position.z],settings:structuredClone(r.character.settings),rotation:r.rotation,scale:r.scale.toArray(),visible:r.visible});}const edits=runtime.captureEdits();edits.snapshots=edits.snapshots.filter(s=>!videoActors.some(a=>s.id==='preview-character:'+a.id));edits.history=[];edits.future=[];return {edits,actors:videoActors.filter(a=>!removed.has(a.id))};}
 };
 const readyTimer=setInterval(()=>{if($('stage').dataset.ready!=='true')return;clearInterval(readyTimer);parent.postMessage({channel:'gt-video-editor',type:'ready'},location.origin);},100);
 addEventListener('gt-dispose',()=>clearInterval(readyTimer),{once:true});
}

const syncVideoClipboard=()=>{clipboard=GTBridge.clipboard.read();syncEditUI();};addEventListener('storage',syncVideoClipboard);addEventListener('focus',syncVideoClipboard);addEventListener('gt-clipboard',syncVideoClipboard);
