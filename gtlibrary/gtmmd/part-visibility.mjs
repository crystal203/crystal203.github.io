import {registeredViews} from './auto-turn.mjs';
import {defaultSideAngle} from './rig.mjs';

const directions=['正面','右侧向','背面','左侧向'];
const slotId=(view,part)=>view+'/'+part.slot.data.name;
const painted=part=>part.tex.rgba.some((value,i)=>i%4===3&&value);

// A Spine slot may contain several painted islands on the same attachment.
// Collect the tracks sharing it so that each native switch has exactly one owner.
export function partGroups(rigs){
  const tracks=new Map();
  function add(track,view,part){
    if(!tracks.has(track))tracks.set(track,new Map());
    const id=slotId(view,part);
    tracks.get(track).set(id,{id,view,part});
  }
  if(rigs[0].skin==='hana_5'){
    // The authored front shoulder attachment splits into two guides when turning.
    rigs.forEach((rig,view)=>{
      for(const [key,part] of rig.parts){
        if(!painted(part))continue;
        let guide=key;
        if(/^cloakF[LR]?$/.test(key))guide='cloakF';
        else if(view===3&&/^(cloak|bodyF)[LR]$/.test(key))guide=key.slice(0,-1)+(key.endsWith('L')?'R':'L');
        add(guide,view,part);
      }
    });
  }else{
    registeredViews(rigs,defaultSideAngle).forEach((map,view)=>{
      for(const [track,chart] of map)add(track,view,chart.p);
    });
  }
  const owners=new Map(),groups=new Set();
  for(const members of tracks.values()){
    const group=new Map(members);
    for(const id of members.keys()){
      const prior=owners.get(id);
      if(!prior||!groups.delete(prior))continue;
      for(const [key,item] of prior)group.set(key,item);
    }
    groups.add(group);
    for(const id of group.keys())owners.set(id,group);
  }
  return [...groups].map(group=>[...group.values()].sort((a,b)=>a.view-b.view))
    .sort((a,b)=>Number(a[0].part.key.startsWith('[base]'))-Number(b[0].part.key.startsWith('[base]'))
      ||a[0].part.key.localeCompare(b[0].part.key));
}

// Keep all bones, bind geometry and correspondences. A hidden source still
// occupies its authored place in Hana's generated profile and occlusion plates.
export function visibleRigs(rigs,hidden){
  if(!hidden.size)return rigs;
  const result=rigs.map((rig,view)=>{
    const parts=new Map(rig.parts);
    for(const [key,part] of parts){
      if(!hidden.has(slotId(view,part)))continue;
      const {w,h}=part.tex;
      parts.set(key,{...part,hidden:true,tex:{w,h,rgba:new Uint8ClampedArray(w*h*4)}});
    }
    return {...rig,parts};
  });
  result.sourceRigs=rigs;
  return result;
}

function thumbnail(tex){
  const canvas=document.createElement('canvas');
  canvas.width=tex.w;canvas.height=tex.h;
  canvas.getContext('2d').putImageData(new ImageData(tex.rgba,tex.w,tex.h),0,0);
  canvas.setAttribute('aria-hidden','true');
  return canvas;
}
function checkbox(name){
  const input=document.createElement('input');
  input.type='checkbox';input.setAttribute('aria-label',name);
  return input;
}
export function bindPartVisibility($,onChange){
  const panel=$('parts'),list=$('part-list'),count=$('part-count'),search=$('part-search');
  let source,storageKey,hidden=new Set(),rows=[];
  function sync(){
    for(const {box,children} of rows){
      for(const [item,input] of children)input.checked=!hidden.has(item.id);
      const visible=children.filter(([,input])=>input.checked).length;
      box.checked=visible===children.length;
      box.indeterminate=visible>0&&!box.checked;
    }
    count.textContent=hidden.size?'已隐藏 '+hidden.size+' 项':'';
    $('part-reset').disabled=!hidden.size;
  }
  function change(items,show){
    for(const {id} of items){if(show)hidden.delete(id);else hidden.add(id);}
    GTBridge.workspace.set(storageKey,[...hidden]);
    sync();
    onChange(visibleRigs(source,hidden));
  }
  function filter(){
    const query=search.value.trim().toLowerCase();
    for(const row of rows)row.element.hidden=!row.search.includes(query);
    $('part-empty').hidden=rows.some(row=>!row.element.hidden);
  }
  $('part-reset').onclick=()=>change(rows.flatMap(row=>row.children.map(([item])=>item)),true);
  search.oninput=filter;
  return function setModel(rigs,character){
    source=rigs;rows=[];list.replaceChildren();count.textContent='';search.value='';
    panel.hidden=!rigs;
    if(!rigs)return;
    storageKey='mmd-parts/'+character+'/'+rigs[0].skin;
    const groups=partGroups(rigs),ids=new Set(groups.flat().map(item=>item.id));
    hidden=new Set((GTBridge.workspace.get(storageKey)??[]).filter(id=>ids.has(id)));
    for(const members of groups){
      const {part}=members[0],name=part.key.split('/').at(-1);
      const row=document.createElement('div');row.className='part-row';
      const box=checkbox('整组显示 '+name);
      box.onchange=()=>change(members,box.checked);
      const details=document.createElement('details'),summary=document.createElement('summary');
      const title=document.createElement('span');title.textContent=name;
      summary.append(thumbnail(part.tex),title);details.append(summary);
      const children=members.map(item=>{
        const raw=item.part.slot.data.name,label=document.createElement('label');
        label.title=item.part.a.path;
        const text=directions[item.view]+' · '+raw,input=checkbox(text);
        input.onchange=()=>change([item],input.checked);
        label.append(input,thumbnail(item.part.tex),document.createTextNode(text));details.append(label);
        return [item,input];
      });
      row.append(box,details);list.append(row);
      rows.push({element:row,box,children,search:[name,...members.map(i=>i.part.slot.data.name+' '+i.part.a.path)].join(' ').toLowerCase()});
    }
    sync();filter();onChange(visibleRigs(rigs,hidden));
  };
}
