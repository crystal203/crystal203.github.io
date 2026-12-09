import {mix,rad,rest} from './motion.mjs';
import {drive,motionOrder,solve} from './rig.mjs';
import {hanaHeadCels} from './hana-head-keys.mjs';
import {frontHeadGrid,frontHeadUV} from './front-landmarks.mjs';
import {drawFrontExpression} from './front-expression.mjs';
import {prepareInk,morphInk} from './ink-morph.mjs';
import {atlasUV,detailFlow,displace,midpointFit} from './feature-flow.mjs';

// Deformation guides are defined in Hana's native pixel units, Y up. Every
// vertex is bound back to the original Spine bone before it is animated.
const cache=new WeakMap();
const frontCache=new WeakMap();
const clamp=t=>Math.max(0,Math.min(1,t));
const smooth=t=>clamp(t)**2*(3-2*clamp(t));
const headKeys=new Set(['[base]head','[base]face','hairF','hairT']);
const jewelKeys=new Set(['helmR','helmdecoR','helmdecoRB']);
const limbPattern=/^\[base\](arm|elbow|leg)([LR])$/;
function curve(x,from,to){
  let i=1;
  while(i<from.length-1&&x>from[i])i++;
  return mix(to[i-1],to[i],(x-from[i-1])/(from[i]-from[i-1]));
}
// A common cage for skull, fringe and eyes. Move the cheek forward, turn
// the far eye around the contour, and retain volume at the back of the skull.
const skullX=[-18,-11,-5,-2,3,7,11,15];
const crownX=[-15,-9,-4,-1,3,6.5,10,13];
const cheekX=[-15.5,-9,1.5,6,11,12,12.7,13.3];
function profileHead(x,y){
  const cheek=smooth((33-y)/10);
  const nose=Math.max(0,1-Math.abs(y-19.5)/2.5)*smooth((x-3)/9);
  return [mix(curve(x,skullX,crownX),curve(x,skullX,cheekX),cheek)+nose,
    y-.65*smooth((x+5)/13)*cheek];
}
function rearHead(x,y){
  // The rear volume is wider behind the ear. Shear the hair ends away
  // from the cheek, keeping the crown as the pivot for the hair mass.
  const low=smooth((38-y)/18);
  const sweep=curve(x,[-18,-12,-5,0,6,12,18],[-15.8,-13.4,-9.1,-5.8,.4,8.6,14.7]);
  return [mix(.91*x,sweep,.5+.5*low)-1.35*low,
    y+low*(x/18)*2.05];
}
function attachmentPoint(key,x,y,rear,sign,sourceView,cal){
  if(headKeys.has(key))return rear?rearHead(x,y):profileHead(x,y);
  if(jewelKeys.has(key)){
    // Fit a horizontal orbit through the native front/back mount and the
    // oblique mount. The right-hand ornament is behind the skull on the left.
    const sideX=-9.5, backX=11, angle=rad(rear?135:90);
    const depth=(sideX+backX*Math.cos(rad(cal)))/Math.sin(rad(cal));
    const target=-backX*Math.cos(angle)+depth*Math.sin(angle);
    const source=sourceView==='back'?backX*sign:sideX;
    if(sign<0)return [-target+(x-source)*.43,y-.5];
    // All three ribbon pieces share one temple pivot. Foreshortening the
    // outer loop on the rear quarter leaves the cheek and eye unobscured.
    return [target+(x-source)*(rear?.67:.90),y+(x-source)*(rear?.17:-.065)];
  }
  if(limbPattern.test(key))return null;
  const hem=smooth((16-y)/14);
  if(rear){
    if(key.startsWith('cloak')){
      const folded=curve(x,[-20,-12,0,8,14,20],[-17,-13.5,-5.6,1.7,5.5,9]);
      return [mix(x*.74-1,folded,hem),y+(x/19)*hem*3.1];
    }
    return [x*.83+.45,y+x*.06];
  }
  // Far panel folds into the body, near panel swings behind the moving
  // arm. The hem and the collar have different radii about the spine.
  switch(key){
    case 'cloakR':return [x*(.62+.23*hem)-2.3*hem,y+hem*(x/21)*1.6];
    case 'cloakL':return [x*.27-2.5*hem,y+1.3*hem];
    case 'cloakB':return [x*.54-4*hem,y+hem*x*.09];
    case 'cloak':return [x*.72-1.7,y+hem*x*.07];
    case 'cloakFL':return [x*.47+.3,y+.8];
    case 'cloakFR':return [x*.78+.5,y+.4];
    default:return [x*.70+.8,y+.075*x];
  }
}
function pointAt(p,u,v){
  const [a,b,c]=p.corners.map(i=>2*i),q=p.setup;
  return [q[a]+(q[b]-q[a])*u+(q[c]-q[a])*v,
    q[a+1]+(q[b+1]-q[a+1])*u+(q[c+1]-q[a+1])*v];
}
function localPoint(b,x,y){
  const dx=x-b.worldX,dy=y-b.worldY,det=b.a*b.d-b.b*b.c;
  return [(b.d*dx-b.b*dy)/det,(b.a*dy-b.c*dx)/det];
}
function sampleSetup(part,x,y){
  const [a,b,c]=part.corners.map(i=>2*i),q=part.setup;
  const ux=q[b]-q[a],uy=q[b+1]-q[a+1],vx=q[c]-q[a],vy=q[c+1]-q[a+1];
  const dx=x-q[a],dy=y-q[a+1],det=ux*vy-uy*vx;
  return [(dx*vy-dy*vx)/det,(ux*dy-uy*dx)/det];
}
function headSurface(rig,blank=false,expression){
  const head=rig.parts.get('[base]head'),tex=head.tex,rgba=tex.rgba.slice();
  // Face ink and bangs belong to the same turning surface as the cheek.
  // Register them in the skull's UVs before bending the mesh; otherwise
  // the eyes drift across the skin as the two camera views exchange coverage.
  for(const key of ['hairF','[base]face']){
    const part=rig.parts.get(key);
    if(!part||(blank&&key==='[base]face'))continue;
    for(let y=0;y<tex.h;y++)for(let x=0;x<tex.w;x++){
      const xy=pointAt(head,(x+.5)/tex.w,(y+.5)/tex.h);
      const [u,v]=sampleSetup(part,...xy);
      if(u<0||u>=1||v<0||v>=1)continue;
      const ink=key==='[base]face'&&expression?expression:part.tex;
      const src=texel(ink,u,v);
      if(ink.rgba[src+3])rgba.set(ink.rgba.subarray(src,src+4),(y*tex.w+x)*4);
    }
  }
  return {...tex,rgba};
}
function nativeOcclusion(rig,p){
  const head=rig.parts.get('[base]head');
  if(p.rank<=head.rank)return p.tex;
  const covers=['hairF','[base]face'].map(k=>rig.parts.get(k)).filter(q=>q&&q.rank>p.rank);
  if(!covers.length)return p.tex;
  const tex=p.tex,rgba=tex.rgba.slice();
  for(let y=0;y<tex.h;y++)for(let x=0;x<tex.w;x++){
    const alpha=4*(y*tex.w+x)+3;
    if(!rgba[alpha])continue;
    const xy=pointAt(p,(x+.5)/tex.w,(y+.5)/tex.h);
    for(const q of covers){
      const [u,v]=sampleSetup(q,...xy);
      if(u>=0&&u<1&&v>=0&&v<1)rgba[alpha]*=1-q.tex.rgba[texel(q.tex,u,v)+3]/255;
    }
  }
  return {...tex,rgba};
}
const landmarks=[0,.2,.4,.55,.68,.78,.88,1];
const faceColumns={
  side:[0,.16,.32,.43,.55,.68,.79,1],
  profile:[0,.17,.37,.54,.66,.78,.92,1],
  passing:[0,.20,.43,.64,.79,.87,.97,1],
  rear:[0,.18,.40,.62,.82,.90,.965,1],
  back:[0,.16,.36,.56,.77,.87,.95,1]
};
function wideUV(u,v,sign,kind){
  const across=sign>0?u:1-u,cheek=smooth((v-.20)/.36);
  const x=mix(across,curve(across,landmarks,faceColumns[kind]),cheek);
  return [sign>0?x:1-x,v];
}
function frontShoulders(part){
  const {w,h,rgba}=part.tex,halves=[];
  for(const [key,start,end] of [['cloakFR',0,Math.floor(w/2)],['cloakFL',Math.floor(w/2),w]]){
    let left=end,right=start;
    for(let y=0;y<h;y++)for(let x=start;x<end;x++)if(rgba[(y*w+x)*4+3]){
      left=Math.min(left,x);right=Math.max(right,x+1);
    }
    if(right<=left)continue;
    const width=right-left,pixels=new Uint8ClampedArray(width*h*4);
    for(let y=0;y<h;y++)pixels.set(rgba.subarray((y*w+left)*4,(y*w+right)*4),y*width*4);
    const q=[pointAt(part,left/w,0),pointAt(part,right/w,0),pointAt(part,left/w,1)];
    halves.push([key,{...part,key,corners:[0,1,2],setup:q.flat(),tex:{w:width,h,rgba:pixels}}]);
  }
  return halves;
}
function guide(rigs,rig,yaw,kind,cal,sign,side,cels){
  const target=solve(rigs,yaw,rest,cal).points;
  drive(rig,target);
  if(side!==rig)drive(side,target);
  const parts=new Map();
  const slots=new Map(rig.parts);
  if(kind==='front'){
    for(const [key,part] of frontShoulders(slots.get('cloakF')))slots.set(key,part);
    slots.delete('cloakF');
  }
  for(const [key,native] of slots){
    if(key==='[base]face'||key==='hairF')continue;
    if(kind==='passing'&&key!=='[base]head')continue;
    const useSide=kind==='rear'&&jewelKeys.has(key)&&sign>0;
    const farMount=sign<0&&jewelKeys.has(key)&&rig===side&&(kind==='native'||kind==='oblique');
    const source=farMount?rigs[0]:useSide?side:rig;
    if(farMount)drive(source,target);
    const p=native.hidden?native:source===rig?native:source.parts.get(key);
    const bone=p.slot.bone,n=source.binds[bone.data.index];
    const baseBone={...n,worldX:n.x,worldY:n.y};
    const root=headKeys.has(key)||jewelKeys.has(key)?'neck':'pelvis';
    const dx=target[root][0]-source.joints[root][0],dy=target[root][1]-source.joints[root][1];
    const surface=headKeys.has(key)||key.startsWith('cloak');
    const skull=key==='[base]head';
    const frontHead=skull&&(kind==='oblique'||kind==='front');
    const nx=frontHead?frontHeadGrid.nx:skull?20:surface?10:2;
    const ny=frontHead?frontHeadGrid.ny:surface?10:2;
    const cel=skull&&cels?cels[kind]:null;
    const local=new Float64Array((nx+1)*(ny+1)*2);
    const uvs=new Float64Array(local.length);
    for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++){
      const pin=2*(j*(nx+1)+i);
      let uv=[i/nx,j/ny];
      if(frontHead)uv=frontHeadUV(i,j,kind==='oblique',sign);
      if(skull&&(cel||kind==='native'))uv=wideUV(...uv,sign,cel?kind:source.view);
      uvs.set(uv,pin);
      const [x,y]=pointAt(p,...uv);
      const bend=kind==='rear'||kind==='profile';
      let shaped=bend&&!cel?attachmentPoint(key,x*sign,y,kind==='rear',sign,source.view,cal):null;
      if(farMount)shaped=[14.8-(x+11)*.35,y-.4];
      // Unmodified geometry stays in its source bone's bind coordinates.
      // For authored guides, invert the bone in its projected guide pose.
      let xy;
      if(cel)xy=localPoint(bone,target.neck[0]+cel.left+uv[0]*cel.w,target.neck[1]+cel.top-uv[1]*cel.h);
      else xy=shaped?localPoint(bone,sign*shaped[0]+dx,shaped[1]+dy):localPoint(baseBone,x,y);
      local.set(xy,pin);
    }
    let rank=p.rank;
    if((farMount||kind==='rear'||kind==='profile')&&jewelKeys.has(key)&&sign<0)rank=.01;
    if(kind==='rear'){
      if(useSide)rank=.84+(p.rank-.6)*.12;
      const near=limbPattern.exec(key);
      if(near&&near[1]!=='leg'&&near[2]===(sign>0?'R':'L'))rank=.555;
    }
    if(kind==='profile'){
      if(sign>0&&jewelKeys.has(key))rank=.84+(p.rank-.6)*.12;
      const nearArm=sign>0?'R':'L',match=limbPattern.exec(key);
      if(match&&match[1]!=='leg')rank=match[2]===nearArm?.44:.065;
      if(key==='cloakR')rank=.34;
      if(key==='cloakL')rank=.045;
    }
    let tex=p.tex;
    if(skull)tex=cel||headSurface(source,frontHead);
    else if(!farMount&&(jewelKeys.has(key)||kind!=='rear'&&kind!=='profile'))tex=nativeOcclusion(source,p);
    prepareInk(tex,undefined,true); // The Hana guide plates use cutout palette inks.
    const slotKey=kind==='oblique'&&sign<0&&/^cloak[LR]$|^bodyF[LR]$|^cloakF[LR]$/.test(key)
      ?key.slice(0,-1)+(key.endsWith('L')?'R':'L'):key;
    parts.set(slotKey,{p,tex,local,uvs,nx,ny,rank,kind,farMount,world:new Float64Array(local.length)});
  }
  return parts;
}
function getFront(solution,sign){
  const {rigs,sideAngle}=solution,side=rigs[sign>0?1:3],front=rigs[0];
  let cached=frontCache.get(side);
  if(cached?.cal===sideAngle)return cached;
  cached={cal:sideAngle,side,front,views:[
    guide(rigs,front,0,'front',sideAngle,sign,side),
    guide(rigs,side,sign*sideAngle,'oblique',sideAngle,sign,side)
  ]};
  cached.flow=detailFlow(cached.views[0].get('[base]head'),cached.views[1].get('[base]head'));
  frontCache.set(side,cached);
  return cached;
}
function getGuides(solution){
  const {rigs,sideAngle}=solution,sign=solution.sector===1?1:-1;
  const side=rigs[sign>0?1:3],back=rigs[2];
  let cached=cache.get(side);
  if(cached?.cal===sideAngle)return cached;
  const keys=[sideAngle,90,135,180];
  const cels=hanaHeadCels(headSurface(side,true),side.parts.get('[base]face').tex,headSurface(back),sign);
  const views=[side,side,back,back].map((r,i)=>guide(rigs,r,sign*keys[i],
    ['native','profile','rear','native'][i],sideAngle,sign,side,cels));
  const passing=guide(rigs,side,sign*110,'passing',sideAngle,sign,side,cels).get('[base]head');
  cached={cal:sideAngle,keys,views,side,back,sign,passing};
  cache.set(side,cached);
  return cached;
}
const animatedCels=new WeakMap();
function movingHead(guides,expression){
  let expressions=animatedCels.get(guides);
  if(!expressions){expressions=new WeakMap();animatedCels.set(guides,expressions);}
  let cels=expressions.get(expression);
  if(!cels){
    cels=hanaHeadCels(headSurface(guides.side,true),expression,headSurface(guides.back),guides.sign);
    cels.native=headSurface(guides.side,false,expression);
    expressions.set(expression,cels);
  }
  return new Map([
    [guides.views[0].get('[base]head'),cels.native],
    [guides.views[1].get('[base]head'),cels.profile],
    [guides.passing,cels.passing],
  ]);
}
function animatedInk(part,tex,index,u,v,head){
  const live=head?.get(part);
  if(!live)return null;
  const j=texel(live,u,v);
  for(let c=0;c<4;c++)if(live.rgba[j+c]!==tex.rgba[index+c])return live.rgba.subarray(j,j+4);
  return null;
}
function pose(part){
  const b=part.p.slot.bone;
  for(let i=0;i<part.local.length;i+=2){
    const x=part.local[i],y=part.local[i+1];
    part.world[i]=b.a*x+b.b*y+b.worldX;
    part.world[i+1]=b.c*x+b.d*y+b.worldY;
  }
}
function texel(tex,u,v){
  const x=Math.max(0,Math.min(tex.w-1,Math.floor(u*tex.w)));
  const y=Math.max(0,Math.min(tex.h-1,Math.floor(v*tex.h)));
  return (y*tex.w+x)*4;
}
function paint(out,layer,t,sign,ox,oy,scale,frontal,settings){
  const {a,b}=layer,first=a||b,last=b||a;
  const key=first.p.key,nx=first.nx,ny=first.ny;
  const shared=a&&b&&a.tex===b.tex;
  const discrete=frontal&&settings.mode==='discrete';
  const chosen=discrete?(settings.side?b:a):null;
  if(discrete&&!chosen)return;
  const registered=frontal||key==='[base]head';
  const farMount=frontal&&sign<0&&jewelKeys.has(key);
  if(discrete&&farMount&&settings.side)return;
  // The oblique rig has an extra underside of the cape. Its medial edge is
  // sewn below the shoulder cap. Unfold it from this edge: a UV wipe starts
  // at the loose tip and leaves a detached pennant around +/-15 degrees.
  const unfolding=frontal&&!a&&key==='cloak';
  const hinge=2*(Math.round(ny/3)*(nx+1)+(sign>0?nx:0));
  const vertices=new Float64Array(first.world.length);
  const flow=key==='[base]head'&&frontal?settings.flow:null,offset=[0,0],sample=[0,0];
  const fit=discrete&&chosen===b&&a&&!shared&&!farMount
    ?(b.fit??=midpointFit(a,b,flow,settings.midPhase)):null;
  const fitWeight=fit?1-smooth(settings.halfPhase-1):0;
  for(let i=0;i<vertices.length;i+=2){
    const start=unfolding?hinge:i;
    let x=mix(first.world[start],last.world[i],t);
    if(frontal&&key==='[base]head'){
      // x(theta) = x(0) cos(theta) + z sin(theta). Solve z using the
      // oblique landmark. Taper at the outline, whose tangent point changes
      // with camera angle. Both render modes use this same registration.
      const interior=Math.sin(Math.PI*first.uvs[i]);
      x+=(first.world[i]-settings.pivot)*settings.arc*interior;
    }
    if(discrete&&farMount){
      const edge=first.world[2*(Math.floor((i/2)/(nx+1))*(nx+1))];
      x=mix(edge,x,1-smooth(settings.halfPhase));
    }
    vertices[i]=ox+scale*x;
    vertices[i+1]=oy-scale*mix(first.world[start+1],last.world[i+1],t);
  }
  function triangle(i,j,k){
    const x=vertices[i*2],y=vertices[i*2+1];
    const ax=vertices[j*2]-x,ay=vertices[j*2+1]-y,bx=vertices[k*2]-x,by=vertices[k*2+1]-y;
    const det=ax*by-ay*bx;
    if(Math.abs(det)<1e-9)return;
    const u0=(i%(nx+1))/nx,v0=Math.floor(i/(nx+1))/ny;
    const du1=(j%(nx+1))/nx-u0,du2=(k%(nx+1))/nx-u0;
    const dv1=Math.floor(j/(nx+1))/ny-v0,dv2=Math.floor(k/(nx+1))/ny-v0;
    const left=Math.max(0,Math.ceil(Math.min(x,x+ax,x+bx)-.5));
    const right=Math.min(out.width-1,Math.floor(Math.max(x,x+ax,x+bx)-.5));
    const top=Math.max(0,Math.ceil(Math.min(y,y+ay,y+by)-.5));
    const bottom=Math.min(out.height-1,Math.floor(Math.max(y,y+ay,y+by)-.5));
    for(let py=top;py<=bottom;py++)for(let px=left;px<=right;px++){
      const dx=px+.5-x,dy=py+.5-y,r=(dx*by-dy*bx)/det,s=(ax*dy-ay*dx)/det;
      if(r<0||s<0||r+s>1)continue;
      const u=u0+r*du1+s*du2,v=v0+r*dv1+s*dv2;
      const across=sign>0?u:1-u;
      const dst=(py*out.width+px)*4;
      // On the far temple the ribbon goes out of sight behind the fringe.
      // Its visible edge stays on the same anatomical side of the head.
      if(!discrete&&farMount&&(u>1-smooth((t-.10)/.80)||(t>.15&&!out.data[dst+3])))continue;
      // A curved ownership boundary advances from the back of the object.
      // Each visible texel has one material, preserving palette and line art.
      let material=discrete?chosen:unfolding?b:a,blend=0;
      if(!discrete&&!shared&&!unfolding){
        const longitude=.5+Math.asin(2*clamp(across)-1)/Math.PI;
        const handoff=registered&&a&&b
          ?(key==='[base]head'?.43+.19*longitude:key.startsWith('cloak')?.58+.09*longitude:.49)
          :clamp(.09+.82*longitude+.11*(v-.5));
        if(registered&&a&&b){
          // Both materials use the same registered eye/cheek mesh. A narrow
          // band hands over ink locally rather than popping the entire plate.
          // Both source images follow the registered anatomical mesh. The
          // ink boundaries interpolate across the whole angular interval.
          blend=smooth(t+(.5-handoff)*2*t*(1-t));
          material=blend>=1?b:a;
        }else material=t>handoff?b:a;
      }
      if(!material||(!frontal&&material.farMount))continue;
      const uv=material.uvs;
      let su=uv[2*i]+r*(uv[2*j]-uv[2*i])+s*(uv[2*k]-uv[2*i]);
      let sv=uv[2*i+1]+r*(uv[2*j+1]-uv[2*i+1])+s*(uv[2*k+1]-uv[2*i+1]);
      if(flow){
        displace(flow,u,v,offset);
        const phase=material===a?-t:1-t;
        atlasUV(material,u+phase*offset[0],v+phase*offset[1],sample);
        [su,sv]=sample;
      }
      if(fit){
        displace(fit,u,v,offset);
        su+=fitWeight*offset[0];sv+=fitWeight*offset[1];
      }
      const tex=material.tex,base=texel(tex,su,sv),alpha=tex.rgba[base+3];
      const live=settings.animatedHead&&key==='[base]head';
      const fromLive=live?animatedInk(material,tex,base,su,sv,settings.animatedHead):null;
      if(blend>0&&blend<1){
        const uvB=b.uvs;
        let bu=uvB[2*i]+r*(uvB[2*j]-uvB[2*i])+s*(uvB[2*k]-uvB[2*i]);
        let bv=uvB[2*i+1]+r*(uvB[2*j+1]-uvB[2*i+1])+s*(uvB[2*k+1]-uvB[2*i+1]);
        if(flow){atlasUV(b,u+(1-t)*offset[0],v+(1-t)*offset[1],sample);[bu,bv]=sample;}
        if(live){
          const bi=texel(b.tex,bu,bv),toLive=animatedInk(b,b.tex,bi,bu,bv,settings.animatedHead);
          if(fromLive||toLive){
            const source=blend<.5?(fromLive??tex.rgba.subarray(base,base+4)):(toLive??b.tex.rgba.subarray(bi,bi+4));
            if(source[3])out.data.set(source,dst);
            continue;
          }
        }
        morphInk(out.data,dst,tex,b.tex,su,sv,bu,bv,blend);
        continue;
      }
      if(fromLive){if(fromLive[3])out.data.set(fromLive,dst);continue;}
      if(!alpha)continue;
      const idx=base;
      if(alpha===255){
        out.data[dst]=tex.rgba[idx];out.data[dst+1]=tex.rgba[idx+1];
        out.data[dst+2]=tex.rgba[idx+2];out.data[dst+3]=255;continue;
      }
      const src=alpha/255,old=out.data[dst+3]/255,total=src+old*(1-src);
      for(let ch=0;ch<3;ch++)out.data[dst+ch]=(tex.rgba[idx+ch]*src+out.data[dst+ch]*old*(1-src))/total;
      out.data[dst+3]=total*255;
    }
  }
  for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
    const k=j*(nx+1)+i;
    triangle(k,k+1,k+nx+2);triangle(k,k+nx+2,k+nx+1);
  }
}
export function drawTurn(out,solution,ox,oy,scale,mode,includeLayer){
  const {points,depths}=solution;
  const angle=Math.min(solution.yaw,360-solution.yaw);
  const frontal=angle<=solution.sideAngle,sign=solution.yaw<=180?1:-1;
  let left,right,t,passing,flow,animatedHead;
  if(frontal){
    const g=getFront(solution,sign);
    [left,right]=g.views;
    flow=g.flow;
    // Orthographic travel of the face around the vertical head axis.
    t=Math.sin(rad(angle))/Math.sin(rad(solution.sideAngle));
    drive(g.side,points);drive(g.front,points);
  }else{
    const g=getGuides(solution),interval=angle<90?0:angle<135?1:2;
    left=g.views[interval];right=g.views[interval+1];
    t=(angle-g.keys[interval])/(g.keys[interval+1]-g.keys[interval]);
    if(interval===1)passing=g.passing;
    const expression=solution.faceTextures?.get(g.side.parts.get('[base]face'));
    if(expression&&interval<2)animatedHead=movingHead(g,expression);
    drive(g.side,points);drive(g.back,points);
    if(sign<0)drive(solution.rigs[0],points);
  }
  const layers=[];
  const settings={mode,flow,animatedHead,midPhase:.5/Math.cos(rad(solution.sideAngle/2)),side:angle>=solution.sideAngle/2,halfPhase:2*angle/solution.sideAngle,pivot:points.neck[0],
    arc:frontal?Math.cos(rad(angle))-1+t*(1-Math.cos(rad(solution.sideAngle))):0};
  for(const key of new Set([...left.keys(),...right.keys()])){
    let a=left.get(key),b=right.get(key),progress=t;
    if(passing&&key==='[base]head'){
      if(angle<110){b=passing;progress=(angle-90)/20;}
      else {a=passing;progress=(angle-110)/25;}
    }
    if(a)pose(a);
    if(b)pose(b);
    let rank=mix((a||b).rank,(b||a).rank,progress);
    if(frontal&&b?.farMount)rank=a.rank;
    rank+=motionOrder((a||b).p,depths);
    layers.push({a,b,rank,progress});
  }
  layers.sort((a,b)=>a.rank-b.rank);
  out.data.fill(0);
  for(const layer of layers){
    if(includeLayer&&!includeLayer((layer.a||layer.b).p.key))continue;
    paint(out,layer,layer.progress,sign,ox,oy,scale,frontal,settings);
    if(frontal&&(layer.a||layer.b).p.key==='[base]head')drawFrontExpression(out,solution,ox/scale,oy/scale,scale,mode);
  }
}
