import {expressionParts} from './expression-parts.mjs';
import {overPixel} from './pixel-composite.mjs';
import {registerAccessories} from './mount-correspondence.mjs';
import {expressionSurface} from './side-expression.mjs';
import {drawFrontExpression} from './front-expression.mjs';
import {mix,rad} from './motion.mjs';
import {drive,motionOrder} from './rig.mjs';
import {detailFlow,displace} from './feature-flow.mjs';
import {prepareInk,morphInk,inkClassCount} from './ink-morph.mjs';

const cache=new WeakMap();
const clamp=x=>Math.min(1,Math.max(0,x));
const smooth=x=>clamp(x)**2*(3-2*clamp(x));
const opposite=s=>s==='L'?'R':'L';
const headKey='[base]head',faceKey='[base]face';
const uvQuad=new Float32Array([0,0,1,0,0,1,1,1]);
const leaf=name=>name.split('/').at(-1);
function identity(p,rig){
  const slot=leaf(p.slot.data.name),bone=leaf(p.slot.bone.data.name);
  // A wing tip can be named by screen side even when its bone is anatomical.
  // Only transfer handedness between names with the same stem.
  const handed=/^(.*?)([LR])([FB]?\d*)$/;
  const s=handed.exec(slot),b=handed.exec(bone);
  if(!s)return slot;
  let side=b&&b[1]===s[1]?b[2]:s[2];
  if(rig.mirrored)side=opposite(side);
  return s[1]+side+s[3];
}
function paletteFor(rigs){
  const histogram=new Map();
  for(const rig of rigs.slice(0,3))for(const {tex} of rig.parts.values()){
    for(let i=0;i<tex.rgba.length;i+=4){
      if(!tex.rgba[i+3])continue;
      const id=(tex.rgba[i]<<16)|(tex.rgba[i+1]<<8)|tex.rgba[i+2];
      histogram.set(id,(histogram.get(id)||0)+1);
    }
  }
  const samples=[...histogram].sort((a,b)=>b[1]-a[1]).map(([id,n])=>({rgb:[id>>16,id>>8&255,id&255],n,d:Infinity}));
  const palette=[[0,0,0]];
  let next=samples[0];
  while(palette.length<inkClassCount){
    palette.push(next.rgb);
    let best=-1;
    for(const p of samples){
      const c=palette.at(-1);
      p.d=Math.min(p.d,p.rgb.reduce((n,x,k)=>n+(x-c[k])**2,0));
      const score=p.d*Math.sqrt(p.n);
      if(score>best){best=score;next=p;}
    }
  }
  return palette;
}
function corners(p,coords){
  return p.corners.flatMap(i=>[coords[2*i],coords[2*i+1]]);
}
function expressionBox(head,face){
  const q=corners(head,head.setup),f=corners(face,face.setup);
  const ax=q[2]-q[0],ay=q[3]-q[1],bx=q[4]-q[0],by=q[5]-q[1],det=ax*by-ay*bx;
  const uv=(x,y)=>[((x-q[0])*by-(y-q[1])*bx)/det,(ax*(y-q[1])-ay*(x-q[0]))/det];
  const [l,top]=uv(f[0],f[1]),[r,bottom]=uv(f[2]+f[4]-f[0],f[3]+f[5]-f[1]);
  return [l,r,top,bottom];
}
// Express the corners of an authored face in an attachment's UV space.
function localFrame(quad,points){
  const ax=quad[2]-quad[0],ay=quad[3]-quad[1],bx=quad[4]-quad[0],by=quad[5]-quad[1],det=ax*by-ay*bx;
  if(Math.abs(det)<1e-8)return null;
  return points.map((_,i)=>{
    const n=i-i%2,x=points[n]-quad[0],y=points[n+1]-quad[1];
    return i%2?(ax*y-ay*x)/det:(by*x-bx*y)/det;
  });
}
function throughFace(uv,x,y,i){return uv[i]+x*(uv[2+i]-uv[i])+y*(uv[4+i]-uv[i]);}
function transformFrame(quad,local){
  return local.map((_,i)=>{
    const n=i-i%2;return throughFace(quad,local[n],local[n+1],i%2);
  });
}
function facialClip(relative,width){
  const x=(relative[2]+relative[4])/2-.5,y=(relative[3]+relative[5])/2-.5;
  // Reveal a one-view fringe from the edge it is attached to. A scale about
  // the head bone can sweep an opaque strand across both eyes on its way out.
  const axis=Math.abs(x)>Math.abs(y)?0:1;
  return {width,axis,reverse:(axis?y:x)>0};
}
function remap(x,lo,hi,a,b){
  if(x<lo)return a*x/Math.max(.0001,lo);
  if(x>hi)return b+(1-b)*(x-hi)/Math.max(.0001,1-hi);
  return mix(a,b,(x-lo)/Math.max(.0001,hi-lo));
}
function texel(tex,u,v){
  const x=Math.min(tex.w-1,Math.floor(clamp(u)*tex.w)),y=Math.min(tex.h-1,Math.floor(clamp(v)*tex.h));
  return 4*(y*tex.w+x);
}
function spans(tex){
  return Array.from({length:tex.h},(_,y)=>{
    let l=tex.w,r=-1;
    for(let x=0;x<tex.w;x++)if(tex.rgba[4*(y*tex.w+x)+3]){l=Math.min(l,x);r=x;}
    return r<0?[.5,.5]:[l/tex.w,(r+1)/tex.w];
  });
}
function chart(p,tex=p.tex){return {p,tex,nx:1,ny:1,uvs:uvQuad,spans:spans(tex)};}
function opaqueCount(tex){
  let n=0;for(let i=3;i<tex.rgba.length;i+=4)if(tex.rgba[i])n++;return n;
}
// Split a rigid head-mounted region along its existing transparent gaps.
// The component UV box stays bound to the original slot and bone.
function islands(p){
  const {w,h,rgba}=p.tex,seen=new Uint8Array(w*h),result=[];
  for(let i=0;i<seen.length;i++){
    if(seen[i]||!rgba[4*i+3])continue;
    const pixels=[i];seen[i]=1;
    let x0=w,y0=h,x1=0,y1=0;
    for(let k=0;k<pixels.length;k++){
      const j=pixels[k],x=j%w,y=Math.floor(j/w);
      x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);
      for(let yy=Math.max(0,y-1);yy<=Math.min(h-1,y+1);yy++)for(let xx=Math.max(0,x-1);xx<=Math.min(w-1,x+1);xx++){
        const q=yy*w+xx;if(!seen[q]&&rgba[4*q+3]){seen[q]=1;pixels.push(q);}
      }
    }
    const tex={w:x1-x0+1,h:y1-y0+1,rgba:new Uint8ClampedArray(4*(x1-x0+1)*(y1-y0+1))};
    for(const j of pixels)tex.rgba.set(rgba.subarray(4*j,4*j+4),4*((Math.floor(j/w)-y0)*tex.w+j%w-x0));
    result.push({...chart(p,tex),box:[x0/w,y0/h,(x1+1)/w,(y1+1)/h],area:pixels.length});
  }
  return result;
}
function frame(c,coords){
  if(c.faceAnchor){
    const {part,quad}=c.faceAnchor;
    return transformFrame(corners(part,coords===c.p.setup?part.setup:part.verts),quad);
  }
  const q=corners(c.p,coords);
  if(c.mirrorShift){
    const bind=corners(c.p,c.p.setup),ax=bind[2]-bind[0],ay=bind[3]-bind[1],bx=bind[4]-bind[0],by=bind[5]-bind[1],det=ax*by-ay*bx;
    if(Math.abs(det)>1e-7){
      const u=c.mirrorShift*by/det,v=-c.mirrorShift*ay/det;
      const dx=u*(q[2]-q[0])+v*(q[4]-q[0]),dy=u*(q[3]-q[1])+v*(q[5]-q[1]);
      for(let i=0;i<6;i+=2){q[i]+=dx;q[i+1]+=dy;}
    }
  }
  if(!c.box)return q;
  const [l,t,r,b]=c.box,pt=(u,v)=>[q[0]+u*(q[2]-q[0])+v*(q[4]-q[0]),q[1]+u*(q[3]-q[1])+v*(q[5]-q[1])];
  return [...pt(l,t),...pt(r,t),...pt(l,b)];
}
function isHeadMount(p){
  const slot=leaf(p.key);
  return leaf(p.slot.bone.data.name)===headKey&&slot!==headKey&&slot!==faceKey;
}
function faceAccessory(p){
  const match=/\/face\/([^/]+)$/.exec(p.a.path||'');
  return match?.[1];
}
function coversOneEye(chart,face){
  const uv=chart.faceUV;
  if(!uv)return false;
  const {w,h}=face.tex,{labels}=expressionParts(face.tex),mass=[0,0],cover=[0,0];
  for(let i=0;i<labels.length;i++){
    const eye=labels[i]-1;
    if(eye<0||eye>1)continue;
    const x=(i%w+.5)/w,y=(Math.floor(i/w)+.5)/h;
    const u=throughFace(uv,x,y,0),v=throughFace(uv,x,y,1);
    mass[eye]++;
    if(u>=0&&u<1&&v>=0&&v<1)cover[eye]+=chart.tex.rgba[texel(chart.tex,u,v)+3]/255;
  }
  const ratio=cover.map((value,i)=>value/Math.max(1,mass[i]));
  return Math.max(...ratio)>.4&&Math.min(...ratio)<.2;
}
function headMounts(rig){
  const mounts=[];
  for(const p of rig.parts.values()){
    if(isHeadMount(p)){
      // A face accessory can have disconnected straps and a lens. Retain
      // their common atlas placement when pinning it to the face.
      if(faceAccessory(p)&&opaqueCount(p.tex))mounts.push({...chart(p),area:opaqueCount(p.tex)});
      else mounts.push(...islands(p));
    }
  }
  const side=rig.view==='back'?-1:1;
  // In either oblique FRONT view the same anatomical side is still on the
  // same side of the screen. Only the native BACK reverses that ordering.
  // Use bind geometry once, never sort by animated x after the orbits cross.
  const center=c=>{const q=frame(c,c.p.setup);return (q[2]+q[4])/2;};
  return mounts.sort((a,b)=>side*(center(a)-center(b)));
}
function viewMap(rig,palette){
  const map=new Map(),visible=[...rig.parts.values()].filter(p=>opaqueCount(p.tex));
  for(const p of visible){
    if(isHeadMount(p))continue;
    const id=p.key===headKey||p.key===faceKey?p.key:identity(p,rig);
    map.set(map.has(id)?id+'#'+p.slot.data.index:id,chart(p));
  }
  const head=map.get(headKey),face=map.get(faceKey);
  // Keep the expression in its own draw-order slot in *every* view.
  // Accessory layers between head and face can differ by direction.
  if(head&&face){
    head.faceBox=expressionBox(head.p,face.p);
    if(rig.view==='side'&&head.p.driver===face.p.driver){
      head.surface=expressionSurface(head.p,face.p,rig.mirrored?-1:1);
      head.profile=chart(head.p,head.surface.plate(1,0,false));
    }
  }
  headMounts(rig).forEach((c,i)=>map.set('head-mount-'+i,c));
  for(const c of map.values()){
    // A helmet can have an enclosed opening in front and an open cheek
    // in side. Align such foreground artwork to the underlying face before
    // interpolating its outline. Respect every authored slot's depth.
    if(face&&c.p!==face.p&&c.p!==head?.p&&(c.p.driver===face.p.driver||c.p.driver?.[0]==='pelvis')){
      const uv=localFrame(frame(c,c.p.setup),corners(face.p,face.p.setup));
      if(uv&&Math.max(uv[0],uv[2],uv[4])>0&&Math.min(uv[0],uv[2],uv[4])<1&&
          Math.max(uv[1],uv[3],uv[5])>0&&Math.min(uv[1],uv[3],uv[5])<1){
        c.faceUV=uv;c.aboveFace=c.p.rank>face.p.rank;
      }
    }
    prepareInk(c.tex,palette);
    if(c.profile)prepareInk(c.profile.tex,palette);
  }
  return map;
}
export function bindingAudit(rig){
  const mounts=headMounts(rig);
  return {skin:rig.skin,view:rig.view,drivers:rig.drivers.size,excluded:rig.excluded,
    headMounts:mounts.map((c,i)=>({id:'head-mount-'+i,slot:c.p.slot.data.name,area:c.area,bindQuad:frame(c,c.p.setup)})),
    slots:[...rig.parts.values()].map(p=>({slot:p.slot.data.name,path:p.a.path,bone:p.slot.bone.data.name,opaqueTexels:opaqueCount(p.tex),
      driver:p.driver?.join(' → ')??null,normalizedSlot:identity(p,rig),
      mounts:mounts.flatMap((c,i)=>c.p===p?['head-mount-'+i]:[])}))};
}
const flows=new WeakMap();
function correspondence(a,b){
  let targets=flows.get(a);
  if(!targets){targets=new WeakMap();flows.set(a,targets);}
  if(!targets.has(b))targets.set(b,detailFlow(a,b));
  return targets.get(b);
}
function outline(c,present){
  const q=frame(c,c.p.verts);
  if(present===1)return q;
  // An unpaired piece retracts towards its actual attachment bone. Clamp
  // the pivot to its footprint so a distant rig origin cannot fling it away.
  const bone=c.p.slot.bone;
  const x=Math.max(Math.min(q[0],q[4]),Math.min(Math.max(q[2],q[4]),bone.worldX));
  const y=Math.max(Math.min(q[1],q[5]),Math.min(Math.max(q[1],q[3]),bone.worldY));
  return q.map((v,i)=>mix(i%2?y:x,v,present));
}
function paint(out,q,a,b,t,hard,chooseB,scale,ox,oy,rearSign,facePose,expressionOnly,clipFace,faceWindow){
  const x=(ox+q[0])*scale,y=(oy-q[1])*scale;
  const ax=(q[2]-q[0])*scale,ay=(q[1]-q[3])*scale,bx=(q[4]-q[0])*scale,by=(q[1]-q[5])*scale;
  const det=ax*by-ay*bx;
  if(Math.abs(det)<1e-6)return;
  const x0=Math.max(0,Math.floor(x+Math.min(0,ax)+Math.min(0,bx))),x1=Math.min(out.width,Math.ceil(x+Math.max(0,ax)+Math.max(0,bx)));
  const y0=Math.max(0,Math.floor(y+Math.min(0,ay)+Math.min(0,by))),y1=Math.min(out.height,Math.ceil(y+Math.max(0,ay)+Math.max(0,by)));
  const direct=facePose&&!rearSign;
  const flow=!direct&&a&&b&&a!==b&&t>0&&t<1?correspondence(a,b):null;
  const delta=[0,0],selected=hard?(chooseB?b:a):(t===1?b:a)||b;
  const box=a?.faceBox&&b?.faceBox?a.faceBox.map((v,i)=>mix(v,b.faceBox[i],t)):null;
  if(!selected)return;
  for(let j=y0;j<y1;j++)for(let i=x0;i<x1;i++){
    const dx=i+.5-x,dy=j+.5-y,u=(by*dx-bx*dy)/det,v=(ax*dy-ay*dx)/det;
    if(u<0||v<0||u>=1||v>=1)continue;
    if(clipFace){
      const across=clipFace.axis?v:u;
      if((clipFace.reverse?1-across:across)>=clipFace.width)continue;
    }
    const dst=4*(j*out.width+i);
    if(direct||(facePose&&t===0)){
      const {surface,phase,farWidth,live}=facePose;
      const code=surface.sample(u,v,phase,farWidth,Boolean(expressionOnly),live);
      if(!expressionOnly||code<0)surface.deposit(out.data,dst,code,facePose.live);
      continue;
    }
    let weight=0,fx=0,fy=0;
    if(faceWindow){
      fx=throughFace(faceWindow,u,v,0);fy=throughFace(faceWindow,u,v,1);
      const outside=Math.max(0,-fx,fx-1,-fy,fy-1);
      weight=1-smooth(outside/.45);
    }
    if(flow)displace(flow,u,v,delta);
    let au=u-t*delta[0],bu=u+(1-t)*delta[0];
    let av=v-t*delta[1],bv=v+(1-t)*delta[1];
    if(flow){
      const as=a.spans[Math.min(a.tex.h-1,Math.floor(clamp(av)*a.tex.h))],bs=b.spans[Math.min(b.tex.h-1,Math.floor(clamp(bv)*b.tex.h))];
      const l=mix(as[0],bs[0],t),r=mix(as[1],bs[1],t);
      if(!weight&&(u<l||u>=r))continue;
      const rel=r>l?(u-l)/(r-l):0,taper=Math.sin(Math.PI*rel);
      au=mix(as[0],as[1],rel)-t*delta[0]*taper*.35;
      bu=mix(bs[0],bs[1],rel)+(1-t)*delta[0]*taper*.35;
    }
    if(weight){
      au=mix(au,throughFace(a.faceUV,fx,fy,0),weight);
      av=mix(av,throughFace(a.faceUV,fx,fy,1),weight);
      bu=mix(bu,throughFace(b.faceUV,fx,fy,0),weight);
      bv=mix(bv,throughFace(b.faceUV,fx,fy,1),weight);
      const inA=au>=0&&au<1&&av>=0&&av<1,inB=bu>=0&&bu<1&&bv>=0&&bv<1;
      if(hard?(chooseB?!inB:!inA):!inA&&!inB)continue;
      // An attachment can cross the face's draw order. When it is in
      // front, use the source view's painted opening in face coordinates.
      if(weight===1&&a.aboveFace!==b.aboveFace){
        const c=a.aboveFace?a:b,valid=c===a?inA:inB;
        if(valid)overPixel(out.data,dst,c.tex.rgba,texel(c.tex,c===a?au:bu,c===a?av:bv));
        continue;
      }
      // An opening seen in both source drawings stays open in between.
      const clearA=!inA||!a.tex.rgba[texel(a.tex,au,av)+3],clearB=!inB||!b.tex.rgba[texel(b.tex,bu,bv)+3];
      if(clearA&&clearB)continue;
    }
    if(box){
      // Register the opening below the fringe to the same moving features.
      // At crown height the hair keeps its original contour correspondence.
      const weight=smooth((v-box[2]+.25)/.25);
      au=mix(au,remap(u,box[0],box[1],a.faceBox[0],a.faceBox[1]),weight);
      bu=mix(bu,remap(u,box[0],box[1],b.faceBox[0],b.faceBox[1]),weight);
      av=mix(av,remap(v,box[2],box[3],a.faceBox[2],a.faceBox[3]),weight);
      bv=mix(bv,remap(v,box[2],box[3],b.faceBox[2],b.faceBox[3]),weight);
    }
    if(!hard&&flow){
      const longitude=rearSign>0?u:1-u;
      const blend=rearSign?clamp((t-.72*longitude-.06*Math.sin(v*Math.PI)+.04)/.26):t;
      if(expressionOnly){
        // The back contour progressively occludes the facial ink. Retain
        // native texel density on the portion of the near eye still visible.
        if(blend<.5){
          const {surface}=facePose,code=surface.sample(au,av,1,0,true,facePose.live);
          if(code<0)surface.deposit(out.data,dst,code,facePose.live);
        }
        continue;
      }
      if(blend===0&&facePose){
        const {surface}=facePose;surface.deposit(out.data,dst,surface.sample(au,av,1,0,false));continue;
      }
      if(blend>0&&blend<1){morphInk(out.data,dst,a.tex,b.tex,au,av,bu,bv,blend);continue;}
      const tex=blend===1?b.tex:a.tex,idx=texel(tex,blend===1?bu:au,blend===1?bv:av);
      overPixel(out.data,dst,tex.rgba,idx);
      continue;
    }
    if(expressionOnly)continue;
    const tex=selected.tex,idx=texel(tex,selected===b?bu:au,selected===b?bv:av);
    overPixel(out.data,dst,tex.rgba,idx);
  }
}
export function registeredViews(rigs,sideAngle){
  let cached=cache.get(rigs);
  if(cached?.angle!==sideAngle){
    if(rigs.sourceRigs){
      const maps=registeredViews(rigs.sourceRigs,sideAngle).map((map,i)=>
        new Map([...map].filter(([,chart])=>!rigs[i].parts.get(chart.p.key).hidden)));
      cache.set(rigs,{angle:sideAngle,maps});
      return maps;
    }
    const palette=paletteFor(rigs),maps=rigs.map(r=>viewMap(r,palette));
    registerAccessories(maps,rigs,frame,sideAngle);
    const frontFace=maps[0].get(faceKey)?.p,mirroredFace=maps[3].get(faceKey)?.p;
    if(frontFace&&mirroredFace)for(const [key,front] of maps[0]){
      const tag=key.startsWith('head-mount-')&&faceAccessory(front.p),mirror=maps[3].get(key);
      if(!tag||!mirror||tag!==faceAccessory(mirror.p)||!coversOneEye(front,frontFace))continue;
      const quad=localFrame(corners(frontFace,frontFace.setup),frame(front,front.p.setup));
      if(!quad)continue;
      // Keep a one-sided face accessory over the authored anatomical eye.
      // The opposite oblique face is reflected, so ordinary slot reflection
      // would move the patch over the other eye.
      mirror.faceAnchor={part:mirroredFace,quad};
      mirror.tex=front.tex;mirror.spans=front.spans;mirror.faceUV=front.faceUV;
    }
    cached={angle:sideAngle,maps};cache.set(rigs,cached);
  }
  return cached.maps;
}
function autoLayers(solution){
  const {rigs,sector,w,points,depths,sideAngle,yaw}=solution;
  const maps=registeredViews(rigs,sideAngle);
  const bindMaps=rigs.sourceRigs?registeredViews(rigs.sourceRigs,sideAngle):maps;
  drive(solution.a,points);drive(solution.b,points);
  const left=maps[sector],right=maps[(sector+1)%4],angle=Math.min(yaw,360-yaw);
  const frontal=angle<=sideAngle,layers=[];
  const travel=Math.sin(rad(angle))/Math.sin(rad(sideAngle));
  const sideMap=sector===1?left:right,backMap=sector===1?right:left;
  const useProfile=!frontal&&sideMap.get(headKey)?.profile&&backMap.has(headKey)&&!backMap.has(faceKey);
  const pairedFace=frontal&&left.has(faceKey)&&right.has(faceKey);
  const cornersRight=pairedFace?corners(right.get(faceKey).p,right.get(faceKey).p.verts):null;
  const faceQuad=pairedFace?corners(left.get(faceKey).p,left.get(faceKey).p.verts)
    .map((v,i)=>mix(v,cornersRight[i],sector===0?travel:1-travel)):null;
  for(const key of new Set([...left.keys(),...right.keys()])){
    if(useProfile&&key===faceKey)continue;
    let a=left.get(key),b=right.get(key);
    if(key===faceKey&&!pairedFace&&solution.faceTextures){
      const active=c=>{
        const tex=solution.faceTextures.get(c?.p);
        if(!tex)return c;
        prepareInk(tex);return chart(c.p,tex);
      };
      a=active(a);b=active(b);
    }
    const p=(a||b).p;
    const present=a&&b?1:a?1-w:w;
    const q0=outline(a||b,key===faceKey?1:present),q1=a&&b?outline(b,1):q0;
    const frontFace=pairedFace&&key===faceKey;
    const geometry=pairedFace&&(key===headKey||frontFace)?(sector===0?travel:1-travel):w;
    let q=q0.map((x,i)=>mix(x,q1[i],geometry));
    const single=a&&!b?a:b&&!a?b:null;
    let fringeClip=null;
    if(faceQuad&&single?.faceUV&&single.aboveFace&&single.p.driver?.[0]==='neck'){
      const facing=localFrame(single.faceUV,[0,0,1,0,0,1]);
      if(facing){
        q=transformFrame(faceQuad,facing);
        fringeClip=facialClip(facing,present);
      }
    }
    // A trimmed, bending ponytail has a different silhouette centroid in
    // each picture. Only rigid head mounts supply a meaningful orbit centre.
    if(key.startsWith('head-mount-')&&a&&b&&!a.faceAnchor&&!b.faceAnchor&&p.driver&&bindMaps.slice(0,3).every(m=>m.has(key))){
      const relative=(c,r)=>{const v=frame(c,c.p.setup);return (v[2]+v[4])/2-r.joints[c.p.driver[0]][0];};
      const [front,oblique,rear]=bindMaps.slice(0,3).map((m,i)=>relative(m.get(key),rigs[i]));
      const bias=(front+rear)/2,lateral=front-bias,depth=(oblique-bias-lateral*Math.cos(rad(sideAngle)))/Math.sin(rad(sideAngle));
      const orbit=bias+lateral*Math.cos(rad(yaw))+depth*Math.sin(rad(yaw));
      const dx=orbit-mix(relative(a,solution.a),relative(b,solution.b),w);
      const [from,to]=p.driver,j=points[from],k=points[to];
      // Apply head parallax in its posed transverse axis, so the mount
      // follows an imported head tilt as well as a camera orbit.
      const length=Math.hypot(k[0]-j[0],k[1]-j[1]);
      const ux=from==='neck'&&length>1e-6?(k[1]-j[1])/length:1;
      const uy=from==='neck'&&length>1e-6?(j[0]-k[0])/length:0;
      for(let i=0;i<q.length;i+=2){q[i]+=dx*ux;q[i+1]+=dx*uy;}
    }
    let first=a,last=b,progress=geometry,rearSign=0,facePose=null;
    const side=sector===1?a:b,back=sector===1?b:a;
    if(useProfile&&key===headKey){
      const phase=smooth((angle-sideAngle)/(90-sideAngle));
      const texture=solution.faceTextures?.get(sideMap.get(faceKey)?.p);
      const live=texture?{texture,labels:texture.labels??expressionParts(texture).labels}:null;
      facePose={surface:side.surface,phase,farWidth:side.surface.width(angle,sideAngle),live};
      if(angle<90){first=side;last=side.profile;progress=phase;}
      else {first=side.profile;last=back;progress=smooth((angle-90)/75);rearSign=yaw<180?1:-1;}
    }
    const rank=mix((a||b).p.rank,(b||a).p.rank,w)+motionOrder(p,depths);
    const clipFace=key===faceKey&&present<1?{width:present,axis:0,reverse:yaw>180}:fringeClip;
    const faceWindow=faceQuad&&a?.faceUV&&b?.faceUV&&(a.aboveFace||b.aboveFace)?localFrame(faceQuad,q):null;
    layers.push({key,q,first,last,progress,rank,rearSign,facePose,frontFace,clipFace,faceWindow});
    if(facePose&&sideMap.has(faceKey)){
      const face=sideMap.get(faceKey).p;
      const gap=face.rank+motionOrder(face,depths)-side.p.rank-motionOrder(side.p,depths);
      layers.push({key:faceKey,q,first,last,progress,rearSign,facePose,expressionOnly:true,
        rank:rank+gap*(sector===1?1-w:w)});
    }
  }
  return layers.sort((a,b)=>a.rank-b.rank);
}
// Include inferred views when framing off-centre equipment. Four authored
// rectangles alone miss a prop reaching its furthest point between anchors.
export function layerBounds(solution){
  const bounds=[Infinity,Infinity,-Infinity,-Infinity];
  for(const {q} of autoLayers(solution)){
    const pts=[...q,q[2]+q[4]-q[0],q[3]+q[5]-q[1]];
    for(let i=0;i<8;i+=2){
      bounds[0]=Math.min(bounds[0],pts[i]);bounds[1]=Math.min(bounds[1],pts[i+1]);
      bounds[2]=Math.max(bounds[2],pts[i]);bounds[3]=Math.max(bounds[3],pts[i+1]);
    }
  }
  return bounds;
}
export function traceAccessories(solution,headOnly=false){
  return autoLayers(solution).filter(l=>l.key.startsWith('head-mount-')||(!headOnly&&l.key.startsWith('accessory-')))
    .map(({key,q,first,last})=>({
      id:key,x:(q[2]+q[4])/2,y:(q[3]+q[5])/2,from:first?.p.slot.data.name,to:last?.p.slot.data.name
    })).sort((a,b)=>a.id.localeCompare(b.id));
}
export function traceHeadMounts(solution){return traceAccessories(solution,true);}
export function drawAuto(out,solution,ox,oy,scale,mode,mountsOnly=false,includeLayer){
  const layers=autoLayers(solution);
  const angle=Math.min(solution.yaw,360-solution.yaw),useSide=angle>=solution.sideAngle/2;
  const hard=angle<=solution.sideAngle&&mode==='discrete',chooseB=solution.sector===0?useSide:!useSide;
  out.data.fill(0);
  for(const l of layers){
    if((mountsOnly&&!l.key.startsWith('head-mount-'))||(includeLayer&&!includeLayer(l.key)))continue;
    if(l.frontFace){
      const positive=solution.sector===0;
      drawFrontExpression(out,solution,ox,oy,scale,mode,
        (positive?l.first:l.last).p,(positive?l.last:l.first).p);
    }else paint(out,l.q,l.first,l.last,l.progress,hard,chooseB,scale,ox,oy,l.rearSign,l.facePose,l.expressionOnly,l.clipFace,l.faceWindow);
  }
}
