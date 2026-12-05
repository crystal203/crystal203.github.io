import {expressionParts} from './expression-parts.mjs';
import {mix} from './motion.mjs';

const clamp=(n,lo=0,hi=1)=>Math.max(lo,Math.min(hi,n));
const faceKey='[base]face',sampling=4;
const vowelShapes={A:[1,1.65,'open'],E:[1.17,.74,'wide'],I:[1.4,.40,'wide'],O:[.69,1.21,'open'],U:[.42,.83,'open']};
export const neutralExpression={blink:0,vowel:'',mouth:0,x:0,y:0};
const light=(r,i)=>.2126*r[i]+.7152*r[i+1]+.0722*r[i+2];
const saturation=(r,i)=>Math.max(...r.subarray(i,i+3))-Math.min(...r.subarray(i,i+3));
const normalized=name=>name.toLowerCase().replace(/[^a-z]/g,'');
const deepSleep=name=>/deepsleep|sleepdeep/.test(normalized(name));
const smile=name=>normalized(name).includes('smile');
const baseSmile=name=>/^(?:base|emo)?smile(?:front|side|back)?$/.test(normalized(name));

function point(q,u,v){return [q[0]+u*(q[2]-q[0])+v*(q[4]-q[0]),q[1]+u*(q[3]-q[1])+v*(q[5]-q[1])];}
function quad(p,coords){return p.corners.flatMap(c=>[coords[c*2],coords[c*2+1]]);}
function inverse(q,x,y){
  const ax=q[2]-q[0],ay=q[3]-q[1],bx=q[4]-q[0],by=q[5]-q[1],det=ax*by-ay*bx;
  return [(by*(x-q[0])-bx*(y-q[1]))/det,(ax*(y-q[1])-ay*(x-q[0]))/det];
}
function bounds(tex,labels,id){
  const b=[tex.w,tex.h,0,0];let count=0;
  for(let k=0;k<labels.length;k++)if(labels[k]===id){
    const x=k%tex.w,y=Math.floor(k/tex.w);
    b[0]=Math.min(b[0],x);b[1]=Math.min(b[1],y);b[2]=Math.max(b[2],x+1);b[3]=Math.max(b[3],y+1);count++;
  }
  return count?{box:b,count}:null;
}
// Reproject trimmed atlas regions into the idle attachment's local grid.
function registered(part,attachment,image,preparePart,bind){
  const verts=new Float32Array(8);
  attachment.computeWorldVertices({...bind,worldX:bind.x,worldY:bind.y},verts,0,2);
  const extra={...part,a:attachment,setup:verts};
  preparePart(extra,image);
  const {w,h}=part.tex,out=new Uint8ClampedArray(w*h*4),dest=quad(part,part.setup),src=quad(extra,verts);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const [u,v]=inverse(src,...point(dest,(x+.5)/w,(y+.5)/h));
    if(u>=0&&u<1&&v>=0&&v<1){
      const j=4*(Math.floor(v*extra.tex.h)*extra.tex.w+Math.floor(u*extra.tex.w));
      out.set(extra.tex.rgba.subarray(j,j+4),4*(y*w+x));
    }
  }
  return {w,h,rgba:out};
}
function features(tex,reference){
  const {labels,split}=expressionParts(tex);
  if(reference?.mouth){
    const {w,h,rgba}=tex,[l,t,r,b]=reference.mouth.box,cx=(l+r)/2;
    const limit=Math.max((r-l)*.8,w*.20),left=Math.max(0,Math.floor(cx-limit)),right=Math.min(w,Math.ceil(cx+limit));
    const top=Math.max(Math.floor(h*.56),Math.floor(t-(b-t)*.83)-1);
    // Locate a candidate mouth relative to the idle mouth. The lowest
    // central connected component is more reliable than an empty scanline
    // in smiles and damage expressions with lowered eyes.
    let seed=-1;
    for(let y=h-1;y>=top&&seed<0;y--)for(let x=left;x<right;x++){
      const i=y*w+x;
      if(rgba[4*i+3]&&(seed<0||Math.abs(x+.5-cx)<Math.abs(seed%w+.5-cx)))seed=i;
    }
    const visited=new Set(seed<0?[]:[seed]),queue=[...visited];
    for(let n=0;n<queue.length;n++){
      const i=queue[n],x=i%w,y=Math.floor(i/w);
      for(let yy=Math.max(top,y-1);yy<=Math.min(h-1,y+1);yy++)for(let xx=Math.max(left,x-1);xx<=Math.min(right-1,x+1);xx++){
        const k=yy*w+xx;
        if(!visited.has(k)&&rgba[4*k+3]){visited.add(k);queue.push(k);}
      }
    }
    for(let i=0;i<labels.length;i++)if(rgba[i*4+3]){
      if(visited.has(i))labels[i]=3;
      else if(labels[i]===3)labels[i]=i%w<split?1:2;
    }
  }
  return {tex,labels,eyes:[bounds(tex,labels,1),bounds(tex,labels,2)],mouth:bounds(tex,labels,3)};
}
function area(part){return part?(part.box[2]-part.box[0])*(part.box[3]-part.box[1]):0;}
function classifyEye(art,id){
  const eye=art.eyes[id-1];if(!eye)return null;
  const {tex,labels}=art,{w,rgba}=tex,[l,t,r,b]=eye.box;
  if(r-l<3||b-t<3)return null;
  const core=[],white=[],dark=[];
  for(let i=0;i<labels.length;i++)if(labels[i]===id){
    const x=i%w,y=Math.floor(i/w),j=i*4;
    if(y<t+.34*(b-t))continue;
    const [red,green,blue]=rgba.subarray(j,j+3),lum=light(rgba,j);
    if(lum>183&&Math.min(red,green,blue)>154&&saturation(rgba,j)<80)white.push(i);
    else if(x>l&&x<r-1&&saturation(rgba,j)>44&&lum<174&&
      (red<green+10||blue>red*.79||(green<red*.65&&blue>green*.78)))core.push(i);
    else if(x>l&&x<r-1&&lum<82&&y>t+.48*(b-t))dark.push(i);
  }
  if(!white.length)return null;
  const adjacent=(i,j)=>Math.abs(i%w-j%w)+Math.abs(Math.floor(i/w)-Math.floor(j/w));
  const chromatic=core.filter(i=>white.some(j=>adjacent(i,j)<=3));
  const seeds=chromatic.length?chromatic:dark.filter(i=>white.some(j=>adjacent(i,j)===1));
  if(!seeds.length||seeds.length>eye.count*.48)return null;
  const iris=new Set([...seeds,...dark.filter(i=>seeds.some(j=>adjacent(i,j)===1))]);
  const sclera=new Set(white.filter(i=>seeds.some(j=>adjacent(i,j)<=3)));
  // A specular point enclosed by the iris travels with it.
  for(const i of sclera)if(iris.has(i-1)&&iris.has(i+1)||iris.has(i-w)&&iris.has(i+w)){
    sclera.delete(i);iris.add(i);
  }
  if(!sclera.size)return null;
  const whiteFor=new Map();
  for(const i of iris){
    let best=-1,distance=Infinity;
    for(const j of sclera){
      const dy=Math.abs(Math.floor(i/w)-Math.floor(j/w)),d=adjacent(i,j)+2*dy;
      if(d<distance){distance=d;best=j;}
    }
    whiteFor.set(i,best);
  }
  const window=new Set([...sclera,...iris]),center=seeds.reduce((v,i)=>v+i%w,0)/seeds.length;
  const gap=Array.from(window,i=>i%w);
  return {iris,window,whiteFor,left:Math.max(.58,center-Math.min(...gap)),
    right:Math.max(.58,Math.max(...gap)-center)};
}
function eyelid(art,alternatives,id){
  const eye=art.eyes[id-1];if(!eye)return null;
  const {box}=eye,h=box[3]-box[1],mid=(box[0]+box[2])/2;
  const choices=alternatives.filter(c=>deepSleep(c.name)).flatMap(c=>{
    const e=c.eyes[id-1];if(!e)return [];
    const [a,b,x,y]=e.box;
    const iris=classifyEye(c,id);
    const vertical=(y-b)/h,weight=e.count/eye.count;
    if(iris||Math.abs((a+x)/2-mid)>Math.max(2,(box[2]-box[0])*.6)||(vertical>=.85&&weight>=.82))return [];
    return [{art:c,box:e.box,score:vertical*.55+weight*.45}];
  }).sort((a,b)=>a.score-b.score);
  return choices[0]??null;
}
function mouthSources(art,alternatives){
  const width=c=>c.mouth.box[2]-c.mouth.box[0],height=c=>c.mouth.box[3]-c.mouth.box[1];
  const choices=[art,...alternatives].filter(c=>c.mouth&&width(c)<=c.tex.w*.56&&height(c)<=c.tex.h*.48);
  if(!art.mouth||width(art)>art.tex.w*.56||height(art)>art.tex.h*.48)return null;
  if(!choices.length)return null;
  const standard=choices.filter(c=>c.name&&baseSmile(c.name));
  const preferred=standard.length?standard:choices.filter(c=>c.name&&smile(c.name));
  const open=(preferred.length?preferred:choices).slice().sort((a,b)=>height(b)*1.7+Math.sqrt(area(b.mouth))-height(a)*1.7-Math.sqrt(area(a.mouth)))[0];
  const wide=(preferred.length?preferred:choices).slice().sort((a,b)=>width(b)/(height(b)+.6)-width(a)/(height(a)+.6))[0];
  
  return {open,wide,authored:open!==art||wide!==art,smile:preferred.length>0};
}
function visiblePresets(rig,part){
  const skeleton=rig.skeleton,data=skeleton.data,frames=[];
  const clips=data.animations.filter(a=>deepSleep(a.name)||smile(a.name));
  if(!clips.length)return frames;
  const probe=new skeleton.constructor(data);probe.setSkin(skeleton.skin);
  for(const animation of clips){
    const times=animation.duration?[0,animation.duration*.5,animation.duration]:[0];
    for(const time of times){
      probe.setToSetupPose();
      animation.apply(probe,-1,time,false,null,1,0,0);
      for(const slot of probe.slots){
        const a=slot.attachment;
        const named=slot.data.index===part.slot.data.index||
          (/(?:^|_)face$/i.test(slot.data.name)&&a?.path?.includes('/'+rig.view+'/face/'));
        if(!named||!slot.color.a||!a||a===part.a||!a.color?.a||!a.region?.page)continue;
        frames.push({a,name:animation.name,bone:slot.bone.data.index});
      }
    }
  }
  return frames;
}
export function prepareExpressionRig(rigs,pack,preparePart){
  const directions=new Map();
  for(const rig of [rigs[0],rigs[1],rigs[3]]){
    const part=rig.parts.get(faceKey);if(!part||part.tex.w*part.tex.h>4096)continue;
    const skeleton=rig.skeleton;
    const art=features(part.tex),attachments=new Map(),index=part.slot.data.index;
    for(const skin of [skeleton.data.defaultSkin,skeleton.skin]){
      const items=[];skin?.getAttachmentsForSlot(index,items);
      for(const entry of items)attachments.set(entry.name,entry.attachment);
    }
    const prefix=part.a.path?.split('/').slice(0,-1).join('/')+'/';
    const alternatives=[],seen=new Set();
    const preset=visiblePresets(rig,part);
    const candidates=[...preset,...Array.from(new Set(attachments.values()),a=>({
      a,name:a.path?.split('/').at(-1)||'',bone:part.slot.bone.data.index
    })).filter(({a})=>a.path?.startsWith(prefix))];
    for(const {a,name,bone} of candidates){
      if(a===part.a||!a.region?.page||!a.computeWorldVertices||a.region.width*a.region.height>4096)continue;
      const key=a.path+'|'+(deepSleep(name)?'sleep':smile(name)?'smile':'face')+'|'+bone;
      if(seen.has(key))continue;
      seen.add(key);
      const image=pack.rasters[pack.pages.indexOf(a.region.page.name)];
      if(!image||alternatives.length>=32)continue;
      alternatives.push({...features(registered(part,a,image,preparePart,rig.binds[bone]),art),name});
    }
    const eyes=[1,2].map(id=>({iris:classifyEye(art,id),closed:eyelid(art,alternatives,id)}));
    if(!art.eyes.some(Boolean)&&!art.mouth)continue;
    directions.set(part,{art,eyes,mouths:mouthSources(art,alternatives),mirrored:rig.mirrored,side:rig.view==='side'});
  }
  return directions;
}
function stamp(out,mask,w,h,src,id,source,target,pupil=null){
  const [l,t,r,b]=target;
  if(r-l<.02||b-t<.02)return;
  const [sl,st,sr,sb]=source,{tex,labels}=src;
  for(let y=Math.max(0,Math.floor(t*sampling));y<Math.min(h,Math.ceil(b*sampling));y++)
    for(let x=Math.max(0,Math.floor(l*sampling));x<Math.min(w,Math.ceil(r*sampling));x++){
    const rx=((x+.5)/sampling-l)/(r-l),ry=((y+.5)/sampling-t)/(b-t);
    if(rx<0||rx>=1||ry<0||ry>=1)continue;
    const sx=mix(sl,sr,rx),sy=mix(st,sb,ry);
    const index=Math.floor(sy)*tex.w+Math.floor(sx);
    if(labels[index]!==id)continue;
    let j=index;
    if(pupil?.window.has(index)){
      const px=Math.floor(sx-pupil.dx),py=Math.floor(sy-pupil.dy),shifted=py*tex.w+px;
      if(px>=0&&px<tex.w&&py>=0&&py<tex.h&&pupil.iris.has(shifted))j=shifted;
      else if(pupil.iris.has(index))j=pupil.whiteFor.get(index);
    }
    out.set(tex.rgba.subarray(4*j,4*j+4),4*(y*w+x));mask[y*w+x]=id;
  }
}
function mouthGeometry(state){
  if(state.vowels){
    let width=0,height=0,total=0,open=0;
    for(const [vowel,shape] of Object.entries(vowelShapes)){
      const weight=state.vowels[vowel]||0;
      width+=shape[0]*weight;height+=shape[1]*weight;total+=weight;
      if(shape[2]==='open')open+=weight;
    }
    return total>0?[width/total,height/total,open>=total*.5?'open':'wide']:null;
  }
  const shape=vowelShapes[state.vowel];if(!shape)return null;
  const prev=vowelShapes[state.fromVowel]||shape,t=state.vowelMix??1;
  return [mix(prev[0],shape[0],t),mix(prev[1],shape[1],t),(t<.5?prev:shape)[2]];
}
function adapted(model,state){
  const {art,eyes,mouths,mirrored,side}=model,{tex}=art;
  const {w,h}=tex,width=w*sampling,height=h*sampling;
  const rgba=new Uint8ClampedArray(width*height*4),labels=new Uint8Array(width*height);
  const mouth=clamp(state.mouth);
  for(const [k,eye] of art.eyes.entries()){
    if(!eye)continue;
    const id=k+1,{closed,iris}=eyes[k],eyePose=state.eyes?.[k===0?'R':'L']??state;
    const blink=clamp(eyePose.blink??0),blinkAmount=blink*blink*(3-2*blink);
    const [l,t,r,b]=eye.box,baseHeight=b-t;
    let close=[mix(l,r,.125),t+baseHeight*.69,mix(l,r,.875),t+baseHeight*.69+.85];
    if(closed){
      const [cl,ct,cr,cb]=closed.box,cx=(cl+cr)/2,cy=(ct+cb)/2;
      const halfW=Math.min((cr-cl)/2,(r-l)*.54),halfH=Math.min((cb-ct)/2,baseHeight*.24);
      close=[cx-halfW,cy-halfH,cx+halfW,cy+halfH];
    }
    const box=eye.box.map((v,i)=>mix(v,close[i],blinkAmount));
    box[3]=Math.max(box[1]+.8,box[3]);
    if(blink>=.6&&closed){
      stamp(rgba,labels,width,height,closed.art,id,closed.box,box);
      continue;
    }
    const x=clamp(eyePose.x??0,-1,1),near=!side||k===(mirrored?1:0);
    const look=iris&&blink<.72&&(x||eyePose.y)?{...iris,
      dx:x*Math.min(1.12,x>0?iris.right:iris.left)*(near?1:.55),
      dy:-clamp(eyePose.y??0,-1,1)*Math.min(.72,baseHeight*.23)*(1-blink)}:null;
    if(blink>=.72&&!closed){
      // Fallback for skins with no authored closure: use the actual upper
      // lash ink to draw a narrow lid, without dragging the iris into it.
      let lash=-1;
      for(let i=0;i<art.labels.length;i++)if(art.labels[i]===id&&Math.floor(i/w)<t+.6*(b-t)&&
        (lash<0||light(tex.rgba,4*i)<light(tex.rgba,4*lash)))lash=i;
      if(lash>=0){
        const y=Math.min(h-1,Math.max(0,Math.floor(box[1])));
        for(let row=y*sampling;row<(y+1)*sampling;row++)
          for(let x=Math.ceil(box[0]*sampling);x<Math.ceil(box[2]*sampling);x++){
          const index=row*width+x;
          rgba.set(tex.rgba.subarray(4*lash,4*lash+4),4*index);labels[index]=id;
        }
      }
    }else stamp(rgba,labels,width,height,art,id,eye.box,box,look);
  }
  if(art.mouth){
    const shape=mouthGeometry(state);
    if(shape&&mouth>0&&mouths){
      const [widthFactor,heightFactor,kind]=shape;
      const source=mouths[kind],box=source.mouth.box;
      const [l,t,r,b]=art.mouth.box,cx=(l+r)/2,cy=(t+b)/2;
      const [x0,y0,x1,y1]=box;
      const stretchX=Math.max(2,r-l,(x1-x0)*.82),stretchY=Math.max(1.65,y1-y0);
      const hw=mix((r-l)/2,clamp(stretchX*widthFactor,.58,w*.45)/2,mouth);
      const hh=mix((b-t)/2,clamp(stretchY*heightFactor,.53,h*.36)/2,mouth);
      const bottom=Math.min(h,cy+hh),top=Math.max(0,bottom-2*hh);
      const sourceArt=mouth<.24?art:source;
      stamp(rgba,labels,width,height,sourceArt,3,sourceArt.mouth.box,[cx-hw,top,cx+hw,bottom]);
    }else stamp(rgba,labels,width,height,art,3,art.mouth.box,art.mouth.box);
  }
  return {w:width,h:height,rgba,labels,pixelScale:sampling};
}
export function expressionFrame(directions,state,explicit){
  const map=new Map();
  for(const [part,model] of directions){
    const value=explicit?.[model.side?'side':'front']||state;
    const eyes=value.eyes?Object.values(value.eyes):[value];
    const mouth=value.mouth&&(value.vowel||value.vowels);
    if(!mouth&&!eyes.some(e=>e.blink||e.x||e.y))continue;
    // The rendering grid is finite. Quantize the cache key much more
    // finely than a texel, so unchanged or nearly identical frames reuse it.
    const weights=value.vowels?Object.values(value.vowels):[];
    const key=[value.vowel,value.fromVowel,value.vowelMix,...[value.mouth,...weights,
      ...eyes.flatMap(e=>[e.blink,e.x,e.y])].map(n=>Math.round((n||0)*128))].join('/');

    if(model.key!==key){model.frame=adapted(model,value);model.key=key;}
    map.set(part,model.frame);
  }
  return map;
}
