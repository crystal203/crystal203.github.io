import {layerBounds} from './auto-turn.mjs';
import {makeRig,solve,defaultSideAngle} from './rig.mjs';
import {preparePart} from './raster.mjs';
import {rest} from './motion.mjs';

const characterPath='resources/spine/character/';
const path=key=>new URL(key,GTResources.root);
async function read(key,type,signal){
  const response=await GTResources.fetch(path(key),{signal});
  if(!response.ok)throw Object.assign(new Error(key+' · HTTP '+response.status),{status:response.status});
  return response[type]();
}

export async function characterCatalog(signal){
  const [script,expansion,names]=await Promise.all([
    read(characterPath+'assets.js','text',signal),
    read('resources/spine-expansion/catalog.json','json',signal),
    read(characterPath+'names.zh.json','json',signal)
  ]);
  const manifest=JSON.parse(script.replace(/^\s*(?:window\.)?spineAssets\s*=\s*/,'').replace(/;\s*$/,''));
  const entries=new Map();
  for(const row of [...(Array.isArray(manifest)?manifest:manifest.assets),...expansion.groups.character]){
    const name=row.name||row;
    entries.set(name,{name,label:row.label||names[name]||names[name+'_5']||name,aliases:row.aliases||[],
      variants:row.variants||manifest.variants?.[name]||['front','side','back']});
  }
  return entries;
}

export function heroStages(hero,signal){
  return read('gtwiki/data/'+encodeURIComponent(hero.file),'json',signal).then(hero=>hero.stages);
}

async function firstFile(names,type,signal){
  let last;
  for(const name of new Set(names)){
    try{return await read(characterPath+name,type,signal);}
    catch(error){if(error.status!==404)throw error;last=error;}
  }
  throw last;
}

async function decode(blob){
  const url=URL.createObjectURL(blob),image=new Image();
  try{image.src=url;await image.decode();return image;}finally{URL.revokeObjectURL(url);}
}

async function loadAtlas(name,signal){
  const atlasText=await firstFile([name+'.atlas',name+'.atlas.txt'],'text',signal);
  const pages=GTSpineCore.pages(atlasText);
  if(!pages.length)pages.push(name+'.png');
  const images=await Promise.all(pages.map(async(page,i)=>decode(await firstFile(i===0?[page,name+'.png',name+'.rgba4444.png']:[page],'blob',signal))));
  return {atlasText,pages,images};
}
async function loadSkeleton(name,direction,signal){
  const stem=direction?name+'_'+direction:name;
  return firstFile([stem+'.bytes',stem+'.skel.bytes'],'arrayBuffer',signal);
}
export async function loadPortrait(entry,signal){
  const directions=[...new Set(['front',...entry.variants,''])];
  const skeleton=(async()=>{
    for(const direction of directions){
      try{return await loadSkeleton(entry.name,direction,signal);}
      catch(error){if(error.status!==404)throw error;}
    }
    throw Error('没有可读取的角色骨架');
  })();
  const [atlas,bytes]=await Promise.all([loadAtlas(entry.name,signal),skeleton]);
  return {...atlas,bytes};
}

export function chooseSkin(name,skins,wanted){
  return [wanted,name+'_5',name,'default',...skins].find(skin=>skins.includes(skin));
}

export async function loadPack(entry,signal){
  const directionFiles=entry.variants.map(async direction=>{
    try{return [direction,await loadSkeleton(entry.name,direction,signal)];}
    catch(error){if(error.status===404)return null;throw error;}
  });
  const [{atlasText,pages,images},files]=await Promise.all([loadAtlas(entry.name,signal),Promise.all(directionFiles)]);
  signal.throwIfAborted();
  const variants=new Map(),skins=new Set();
  for(const [direction,bytes] of files.filter(Boolean)){
    const {data}=GTSpineCore.parse({spine,atlasText,bytes,images,createTexture:image=>new spine.FakeTexture(image)});
    variants.set(direction,{data});
    for(const skin of data.skins)skins.add(skin.name);
    if(!data.skins.length)skins.add('default');
  }
  if(!variants.size)throw Error('没有可读取的角色骨架');
  return {entry,images,pages,variants,skins:[...skins]};
}
export function hasSkin(data,skin){return data.findSkin(skin)||(!data.skins.length&&skin==='default');}
export function projectPack(pack,skin){
  const views=['front','side','back'];
  if(!views.every(v=>pack.variants.has(v)&&hasSkin(pack.variants.get(v).data,skin)))throw Error('此皮肤的方向资料不足三向');
  const rasters=pack.rasters??=pack.images.map(image=>{
    const c=document.createElement('canvas');c.width=image.width;c.height=image.height;
    const ctx=c.getContext('2d');ctx.drawImage(image,0,0);return ctx.getImageData(0,0,c.width,c.height);
  });
  const rigs=[0,1,2,1].map((n,i)=>makeRig(spine,pack.variants.get(views[n]).data,views[n],i===3,skin,true));
  // The head tip is an editor handle. Its length can differ threefold
  // between views even when the painted head has the same height.
  const headLength=Math.hypot(...rigs[0].joints.crown.map((v,i)=>v-rigs[0].joints.neck[i]));
  let texels=0;
  for(const r of rigs){
    if(!r.parts.size||r.excluded.some(s=>s.reason==='蒙皮网格'))throw Error('此皮肤使用原生附件布局');
    for(const b of r.drivers.values()){
      const [a,z]=b;
      if(Math.hypot(r.joints[a][0]-r.joints[z][0],r.joints[a][1]-r.joints[z][1])<1e-6)throw Error('人体骨段没有可投影的长度');
    }
    const {neck,crown}=r.joints;
    const length=Math.hypot(crown[0]-neck[0],crown[1]-neck[1]);
    r.joints.crown=crown.map((v,i)=>neck[i]+(v-neck[i])*headLength/length);
    for(const p of r.parts.values()){
      const page=pack.pages.indexOf(p.a.region.page.name);
      texels+=p.a.region.width*p.a.region.height;
      if(texels>350000)throw Error('高分辨率附件使用原生渲染');
      preparePart(p,rasters[page]);
    }
  }
  return rigs;
}

// Keep one camera for the whole motion, including wide floating companions.
const boundsCache=new WeakMap();
export function cameraScale(rigs,width=92,height=74,originX=46.5,originY=57,sideAngle=defaultSideAngle){
  let cached=boundsCache.get(rigs);
  if(cached?.sideAngle!==sideAngle){
    let x0=0,y0=0,x1=0,y1=0;
    for(const rig of rigs)for(const p of rig.parts.values()){
      if(!p.tex.rgba.some((c,i)=>i%4===3&&c))continue;
      for(let i=0;i<8;i+=2){
        x0=Math.min(x0,p.setup[i]);x1=Math.max(x1,p.setup[i]);
        y0=Math.min(y0,p.setup[i+1]);y1=Math.max(y1,p.setup[i+1]);
      }
    }
    if(rigs[0].skin!=='hana_5')for(let a=0;a<360;a+=10){
      const b=layerBounds(solve(rigs,a,rest,sideAngle));
      x0=Math.min(x0,b[0]);y0=Math.min(y0,b[1]);x1=Math.max(x1,b[2]);y1=Math.max(y1,b[3]);
    }
    cached={sideAngle,x0,y0,x1,y1};boundsCache.set(rigs,cached);
  }
  const {x0,y0,x1,y1}=cached;
  return Math.min(1,originX/(4-x0),(width-originX)/(4+x1),originY/(4+y1),(height-originY)/(4-y0));
}

