import {chooseSkin,loadPortrait} from './character-assets.mjs?v=face-gain';

const size=36;
const atlasRoot=new URL('../resources/previews/',import.meta.url);

async function loadSheet(signal){
  const [data,image]=await Promise.all([
    GTResources.fetch(new URL('characters.json',atlasRoot),{signal}).then(response=>{
      if(!response.ok)throw Error('Thumbnail index HTTP '+response.status);
      return response.json();
    }),
    GTResources.image(new URL('characters.webp',atlasRoot),{signal})
  ]);
  const regions=new Map(),tiers=new Map();
  for(const region of GTAtlasCore.parse(data,image)){
    if(region.w<1||region.h<1||(region.w===1&&region.h===1))continue;
    regions.set(region.name,region);
    const match=/^(.*)_(\d{1,2})$/.exec(region.name);
    if(match&&Number(match[2])>(tiers.get(match[1])?.tier??-1))tiers.set(match[1],{region,tier:Number(match[2])});
  }
  return {regions,tiers,image};
}

function drawFromSheet(canvas,sheet,name){
  if(!sheet)return false;
  const {regions,tiers,image}=sheet;
  const alternate=name.endsWith('_b')?name.slice(0,-2):name+'_b';
  const region=regions.get(name)??regions.get(name+'_5')??regions.get(name.replace(/_\d{1,2}$/,''))??tiers.get(name)?.region??regions.get(alternate);
  if(!region)return false;
  const scale=(size-4)/Math.max(region.w,region.h),w=region.w*scale,h=region.h*scale;
  const context=canvas.getContext('2d');
  context.translate(Math.round((size-w)/2),Math.round((size-h)/2));
  GTAtlasCore.draw(context,image,region,w,h);
  return true;
}

function spinePortraitRenderer(){
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=size;
  const gl=canvas.getContext('webgl',{alpha:true,premultipliedAlpha:true,antialias:false});
  if(!gl)return null;
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);
  const renderer=new spine.webgl.SceneRenderer(canvas,gl);
  function render(portrait,name){
    const model=GTSpineCore.parse({spine,...portrait,createTexture:image=>new spine.webgl.GLTexture(gl,image)});
    try{
      const skeleton=new spine.Skeleton(model.data);
      const skin=chooseSkin(name,model.data.skins.map(skin=>skin.name));
      if(skin)skeleton.setSkinByName(skin);
      skeleton.setToSetupPose();
      const idle=model.data.animations.find(animation=>/(^|[/_])idle([/_]|$)/i.test(animation.name));
      idle?.apply(skeleton,-1,0,false,null,1,spine.MixBlend.replace,spine.MixDirection.mixIn);
      skeleton.updateWorldTransform();
      const origin=new spine.Vector2(),bounds=new spine.Vector2();
      skeleton.getBounds(origin,bounds,[]);
      if(![origin.x,origin.y,bounds.x,bounds.y].every(Number.isFinite)||Math.max(bounds.x,bounds.y)<=0)return null;
      for(const page of model.atlas.pages)page.texture.setFilters(gl.NEAREST,gl.NEAREST);
      const camera=renderer.camera;
      camera.position.x=origin.x+bounds.x/2;camera.position.y=origin.y+bounds.y/2;
      camera.viewportWidth=camera.viewportHeight=Math.max(bounds.x,bounds.y)*size/(size-4);
      gl.viewport(0,0,size,size);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);
      renderer.begin();renderer.drawSkeleton(skeleton,true);renderer.end();
      const copy=document.createElement('canvas');
      copy.width=copy.height=size;
      copy.getContext('2d').drawImage(canvas,0,0);
      return copy;
    }finally{model.dispose();}
  }
  return {render,dispose(){
    renderer.dispose();
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }};
}

export function characterThumbnails(list,signal){
  let sheet,renderer,tail=Promise.resolve();
  const pending=new Map(),cache=new Map();
  function paint(canvas,entry){
    sheet??=loadSheet(signal).catch(()=>null);
    sheet.then(atlas=>{
      if(!canvas.isConnected||signal.aborted)return;
      if(drawFromSheet(canvas,atlas,entry.name)){canvas.dataset.source='atlas';return;}
      // Only cards revealed by scrolling need their own Spine assets.
      tail=tail.then(async()=>{
        if(!canvas.isConnected||signal.aborted)return;
        let icon=cache.get(entry.name);
        if(!icon){
          if(renderer===undefined)renderer=spinePortraitRenderer();
          if(!renderer)return;
          const portrait=await loadPortrait(entry,signal);
          signal.throwIfAborted();
          icon=renderer.render(portrait,entry.name);
          if(!icon)return;
          cache.set(entry.name,icon);
          if(cache.size>160)cache.delete(cache.keys().next().value);
        }
        canvas.getContext('2d').drawImage(icon,0,0);
        canvas.dataset.source='spine';
      }).catch(()=>{});
    });
  }
  const observer=new IntersectionObserver(changes=>{
    for(const {target,isIntersecting} of changes){
      if(!isIntersecting)continue;
      observer.unobserve(target);
      const entry=pending.get(target);
      pending.delete(target);
      if(entry)paint(target,entry);
    }
  },{root:list,rootMargin:'72px 0px'});
  function reset(){observer.disconnect();pending.clear();}
  signal.addEventListener('abort',()=>{reset();cache.clear();renderer?.dispose();},{once:true});
  function create(entry){
    const canvas=document.createElement('canvas');
    canvas.className='character-thumb';canvas.width=canvas.height=size;
    canvas.setAttribute('aria-hidden','true');
    pending.set(canvas,entry);observer.observe(canvas);
    return canvas;
  }
  return {create,reset};
}
