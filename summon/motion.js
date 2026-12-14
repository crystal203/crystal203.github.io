window.motionData={};
function portraitId(hero){
  const frame=ART_FRAME[hero.art];
  return (state.artRegion==='jp'?frame?.jpId:frame?.globalId)||hero.art;
}
function portraitBackground(hero,fallback=LOBBY.gacha_bg_hero_00){
  const path=ART_FRAME[portraitId(hero)]?.bg;
  if(path)return path.startsWith('./')?path:LIB+path;
  return hero.bg?LIB+'gtwiki/backgrounds/'+hero.bg:fallback;
}
async function decodePicture(url){
  const image=new Image();image.src=url;
  await image.decode();
  return image;
}
// The atlas stores (R*A,G*A,B*A,A). A plain drawImage multiplies by A again.
// The sRGB filter restores the stored RGB at full opacity, then subtracts
// (0,0,0,1-A) from that premultiplied result. This filter needs no pixel readback,
// including when the atlas is a sibling file opened through file://.
async function preparePortraitAtlas(source){
  const canvas=document.createElement('canvas');
  canvas.width=source.width;canvas.height=source.height;
  const ctx=canvas.getContext('2d');
  if('filter' in ctx){
    ctx.filter='url(#spine-pma)';
    ctx.drawImage(source,0,0);
  }else{
    // A same-origin page can also recover straight RGB without SVG filters.
    ctx.drawImage(source,0,0);
    let pixels;
    try{pixels=ctx.getImageData(0,0,canvas.width,canvas.height)}
    catch(error){
      if(error.name==='SecurityError')return source;
      throw error;
    }
    const rgba=pixels.data;
    for(let i=0;i<rgba.length;i+=4){
      const alpha=rgba[i+3];
      if(alpha===0||alpha===255)continue;
      const scale=255/alpha;
      rgba[i]*=scale;rgba[i+1]*=scale;rgba[i+2]*=scale;
    }
    ctx.putImageData(pixels,0,0);
  }
  return typeof createImageBitmap==='function'?createImageBitmap(canvas):canvas;
}
const skeletons=new Map();
async function readMotion(id){
  if(skeletons.has(id))return skeletons.get(id);
  const load=(async()=>{
    if(!motionData[id])await new Promise((ok,no)=>{
      const script=document.createElement('script');
      script.src='motion/'+id+'.js';script.onload=ok;script.onerror=no;
      document.head.append(script);
    });
    const alternate=/[sb]$/.test(id);
    const front=alternate?Number(id.slice(0,-1)):id;
    if(alternate&&!motionData[front])await readMotion(front);
    const record=alternate?{...motionData[front],...motionData[id]}:motionData[id];
    const url=record.src.startsWith('data:')?record.src:LIB+record.src;
    const picture=sourcesFor(url).length>1?GTDelivery.image(url):decodePicture(url);
    let bytes=Uint8Array.from(atob(record.gz||record.skel),c=>c.charCodeAt(0));
    if(record.gz) bytes=new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
    const source=await picture;
    const image=ART_FRAME[id]?await preparePortraitAtlas(source):source;
    const atlas=new spine.TextureAtlas(record.atlas,()=>({getImage:()=>image,setFilters(){},setWraps(){},dispose(){}}));
    const data=new spine.SkeletonBinary(new spine.AtlasAttachmentLoader(atlas)).readSkeletonData(bytes);
    return {image,data,skin:record.skin};
  })();
  skeletons.set(id,load);
  if(skeletons.size>14)skeletons.delete(skeletons.keys().next().value);
  return load;
}
// Texture coordinates never change during skeletal deformation. Cache the
// inverse UV basis and restrict each draw to its own padded atlas rectangle.
function prepareAttachment(a,image){
  const uv=a.uvs,tri=a.triangles||[0,1,2],faces=[];
  for(let i=0;i<tri.length;i+=3){
    const u=2*tri[i],v=2*tri[i+1],w=2*tri[i+2];
    const tx=uv[u]*image.width,ty=uv[u+1]*image.height;
    const x1=uv[v]*image.width-tx,y1=uv[v+1]*image.height-ty;
    const x2=uv[w]*image.width-tx,y2=uv[w+1]*image.height-ty;
    const det=x1*y2-x2*y1;
    if(Math.abs(det)<.0001)continue;
    const pad=a.triangles?3:0;
    const x=tx+Math.min(0,x1,x2)-pad,y=ty+Math.min(0,y1,y2)-pad;
    const width=tx+Math.max(0,x1,x2)+pad-x,height=ty+Math.max(0,y1,y2)+pad-y;
    faces.push({u,v,w,tx,ty,x,y,width,height,a:y2/det,b:-y1/det,c:-x2/det,d:x1/det});
  }
  return {vertices:new Float32Array(uv.length),faces,quad:!a.triangles};
}
function paintAttachment(ctx,img,part,W,H){
  const {faces,vertices:v,quad}=part;
  for(const f of faces){
    const {u,v:j,w:k}=f;
    const x=v[u],y=v[u+1],p=v[j]-x,q=v[j+1]-y,r=v[k]-x,s=v[k+1]-y;
    if(!quad&&(Math.max(x,x+p,x+r)<0||Math.min(x,x+p,x+r)>W||
       Math.max(y,y+q,y+s)<0||Math.min(y,y+q,y+s)>H||Math.abs(p*s-q*r)<.01))continue;
    const A=p*f.a+r*f.b,B=q*f.a+s*f.b,C=p*f.c+r*f.d,D=q*f.c+s*f.d;
    if(!quad){
      const mx=x+(p+r)/3,my=y+(q+s)/3;
      ctx.save();ctx.beginPath();
      for(let i=0;i<3;i++){
        const n=i===0?u:i===1?j:k;
        const dx=v[n]-mx,dy=v[n+1]-my;
        const expand=1+.68/Math.sqrt(Math.max(1,dx*dx+dy*dy));
        ctx.lineTo(mx+dx*expand,my+dy*expand);
      }
      ctx.closePath();ctx.clip();
    }
    ctx.setTransform(A,B,C,D,x-A*f.tx-C*f.ty,y-B*f.tx-D*f.ty);
    ctx.drawImage(img,f.x,f.y,f.width,f.height,f.x,f.y,f.width,f.height);
    if(quad)ctx.resetTransform();else ctx.restore();
  }
}
// Local canvas coordinates in design pixels. Keep the origin fixed through the
// whole animation, independent of animated wings, weapons or secondary actors.
function framePortrait(c,id,W,H){
  const frame=ART_FRAME[id];
  if(!frame)return;
  const [dx,dy,scale]=frame.ui;
  const units=frame.units;
  let x=W/2,y,px;
  if(c.packagePortrait){
    const [ox,oy,zoom]=frame.pack||[0,0,1];
    px=.007*4000;
    x+=ox*px;y=(.13747-.07)*4000-oy*px;
    px*=zoom;
  }else{
    const stage=c.stagePortrait;
    const [faceY,ppu]=stage?[410,20]:c.id==='bestArt'?[182,20]:
      c.classList.contains('storyArt')?[198,18]:[231,22];
    px=H/(stage?1160:720)*ppu;
    x+=dx*px;y=faceY*px/ppu-dy*px;
    px*=scale;
    if(stage){c.origin=[W/2,faceY*H/1160];c.units=px}
  }
  const z=px*units;
  return {x:(W/2-x)/z,y:(y-H/2)/z,z};
}
async function animateArt(canvas,id,weapon=false,pose='idle'){
  if(!canvas||!id||!window.spine)return;
  try{
    const suffix=String(id).endsWith('s')?'_side':String(id).endsWith('b')?'_back':'_front';
    const {image,data,skin:skinName}=await readMotion(id);
    if(suffix!=='_front')id=Number(id.slice(0,-1));
    if(!canvas.isConnected)return;
    const figure=new spine.Skeleton(data),pixel=id>=90000;
    const preferred=canvas.spineSkin||skinName||(id===90010?'normal':null);
    const skin=preferred?data.findSkin(preferred):id<90010&&pixel?data.skins.find(x=>x.name.includes(weapon?'weapon':'hero')):null;
    if(skin)figure.setSkin(skin);
    figure.setToSetupPose();
    const action=new spine.AnimationState(new spine.AnimationStateData(data));
    const anim=data.findAnimation('idle'+suffix)||data.findAnimation('idle')||data.animations[0];
    if(anim)action.setAnimation(0,anim.name,true);
    canvas.pose=(name,loop=true,emotion='',speed=1)=>{
      action.timeScale=speed;
      const chosen=data.findAnimation(name+suffix)||data.findAnimation('victory_'+name+suffix)||data.findAnimation(name)||anim;
      if(chosen){
        action.setAnimation(0,chosen.name,loop);
        canvas.dataset.action=chosen.name;
      }
      const mood=emotion||(canvas.stageActor||name==='idle'?'idle':'smile');
      const face=data.findAnimation('[emo]'+mood+suffix)||data.findAnimation('[emo]idle'+suffix);
      if(face)action.setAnimation(1,face.name,true);
    };
    if(id>=90010||id===88999)canvas.pose(...(canvas.pendingPose||[pose]));
    else if(pose==='entrance'&&anim){
      const intro=data.findAnimation('entrance_cn')||data.findAnimation('entrance');
      if(intro){
        action.setAnimation(0,intro.name,false);
        action.addAnimation(0,(data.findAnimation('idle_cn')||anim).name,true,0);
      }
    }
    const portrait=!pixel&&id!==88999;
    if(portrait&&!canvas.packagePortrait){
      const density=canvas.stagePortrait?1:Math.min(2,Math.max(1.28,devicePixelRatio*Math.min(innerWidth/1280,innerHeight/720)));
      canvas.width=Math.round(canvas.width*density);canvas.height=Math.round(canvas.height*density);
    }
    const ctx=canvas.getContext('2d');ctx.imageSmoothingEnabled=!pixel;
    if(portrait)ctx.imageSmoothingQuality='medium';
    const cache=new WeakMap(),parts=[];
    const interval=1000/(pixel?24:30);
    const W=canvas.width,H=canvas.height;
    let bounds=portrait?framePortrait(canvas,id,W,H):null,prev=0,next=0;
    function draw(t){
      if(!canvas.isConnected)return;
      if(canvas.frozen){prev=t;requestAnimationFrame(draw);return}
      if(t+.5<next||!canvas.getClientRects().length||document.hidden){requestAnimationFrame(draw);return}
      next=next&&t-next<interval*.5?next+interval:t+interval;
      if(canvas.poseTime!=null){
        // Align the two Spine tracks with the stage even after a slow frame or a late load.
        action.update(0);
        for(const track of action.tracks)if(track)track.trackTime=canvas.poseTime*action.timeScale;
      }else action.update(Math.min((t-prev)/1000,.15));
      prev=t;action.apply(figure);figure.updateWorldTransform();
      parts.length=0;let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity;
      for(const slot of figure.drawOrder){
        const a=slot.getAttachment();
        if(!a?.uvs||!slot.bone.active||slot.color.a*a.color.a<.01)continue;
        let part=cache.get(a);
        if(!part){
          part=prepareAttachment(a,image);cache.set(a,part);
        }
        const v=part.vertices;
        if(a.triangles)a.computeWorldVertices(slot,0,v.length,v,0,2);
        else a.computeWorldVertices(slot.bone,v,0,2);
        if(!bounds)for(let i=0;i<v.length;i+=2){
          minX=Math.min(minX,v[i]);maxX=Math.max(maxX,v[i]);
          minY=Math.min(minY,v[i+1]);maxY=Math.max(maxY,v[i+1]);
        }
        part.alpha=a.color.a*slot.color.a;
        part.blend=slot.data.blendMode;
        parts.push(part);
      }
      if(!parts.length){requestAnimationFrame(draw);return}
      if(id===88999)bounds={x:0,y:0,z:.5};
      if(canvas.packageActor&&!bounds){
        // Foot pivot at y=-.0713, local scale .144, 50 pixels per unit.
        const z=.144*2000/50;
        bounds={x:0,y:((.12464+.0713)*2000-H/2)/z,z};
      }
      if(canvas.stageActor&&!bounds){
        // Preserve the authored foot origin across direction and pose changes.
        const z=W/136;
        bounds={x:0,y:34,z};
      }
      bounds??={x:(minX+maxX)/2,y:(minY+maxY)/2,z:.95*Math.min(W/(maxX-minX),H/(maxY-minY))};
      ctx.clearRect(0,0,W,H);
      let blend=0;
      ctx.globalCompositeOperation='source-over';
      for(const part of parts){
        ctx.globalAlpha=part.alpha;
        if(blend!==part.blend){
          blend=part.blend;
          ctx.globalCompositeOperation=['source-over','lighter','multiply','screen'][blend]||'source-over';
        }
        const v=part.vertices;
        for(let i=0;i<v.length;i+=2){
          v[i]=(v[i]-bounds.x)*bounds.z+W/2;
          v[i+1]=(bounds.y-v[i+1])*bounds.z+H/2;
        }
        paintAttachment(ctx,image,part,W,H);
      }
      canvas.classList.add('loaded');
      if(anim)requestAnimationFrame(draw);
    }
    requestAnimationFrame(draw);
  }catch(e){console.warn('立绘加载失败',id,e)}
}
