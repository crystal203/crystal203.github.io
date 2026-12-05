import {expressionParts} from './expression-parts.mjs';
import {overPixel} from './pixel-composite.mjs';
// Keep facial ink in its own Spine attachment coordinates while projecting
// it onto the turning head. UVs are continuous until the final atlas lookup.
const clamp=x=>Math.max(0,Math.min(1,x));
const smooth=x=>clamp(x)**2*(3-2*clamp(x));
function setup(p){return p.corners.flatMap(i=>[p.setup[2*i],p.setup[2*i+1]]);}
function ink(tex,x,y){
  if(x<0||y<0||x>=tex.w||y>=tex.h)return -1;
  const i=4*(Math.floor(y)*tex.w+Math.floor(x));
  return tex.rgba[i+3]?i:-1;
}
export function expressionSurface(head,face,sign){
  const skin=head.tex,exp=face.tex,h=setup(head),f=setup(face);
  const ax=f[2]-f[0],ay=f[3]-f[1],bx=f[4]-f[0],by=f[5]-f[1],det=ax*by-ay*bx;
  const faceX=(dx,dy)=>exp.w*(by*dx-bx*dy)/det,faceY=(dx,dy)=>exp.h*(ax*dy-ay*dx)/det;
  const x0=faceX(h[0]-f[0],h[1]-f[1]),xu=faceX(h[2]-h[0],h[3]-h[1]),xv=faceX(h[4]-h[0],h[5]-h[1]);
  const y0=faceY(h[0]-f[0],h[1]-f[1]),yu=faceY(h[2]-h[0],h[3]-h[1]),yv=faceY(h[4]-h[0],h[5]-h[1]);
  const {labels,columns,split}=expressionParts(exp);
  function centroid(start,end){
    let mass=0,sum=0;
    for(let x=start;x<end;x++){mass+=columns[x];sum+=(x+.5)*columns[x];}
    return mass?sum/mass:(start+end)/2;
  }
  const left=centroid(0,split),right=centroid(split,exp.w),far=sign>0?right:left;
  const sep=Math.abs((right-left)/xu),longitude=Math.asin(Math.min(.9,sep));
  const nearId=sign>0?1:2,farId=3-nearId;
  // Positive return values address the skin, negative ones the expression.
  // Zero is transparent. Leave enough room to represent index zero.
  function sample(u,v,phase,farWidth,includeInk=true,live){
    const turn=sign*.17*phase;
    const su=u-turn*Math.sin(Math.PI*u)*smooth((v-.24)/.39);
    const base=ink(skin,su*skin.w,v*skin.h);
    if(!includeInk)return base+1;
    const active=live?.texture??exp,mask=live?.labels??labels,scale=active.pixelScale??1;
    const sx=x0+xu*u+xv*v,sy=y0+yu*u+yv*v;
    const cheekX=x0+xu*su+xv*v,cheekY=y0+yu*su+yv*v;
    const lip=ink(active,scale*cheekX,scale*cheekY);
    if(lip>=0&&mask[lip/4]===3)return -lip-1;
    // Translate the complete near lid, iris and brow as one painted unit.
    // The compound head warp would compress the eye differently on each row.
    const shift=turn*.89,nx=sx-xu*shift,ny=sy-yu*shift;
    const nearEye=ink(active,scale*nx,scale*ny);
    if(nearEye>=0&&mask[nearEye/4]===nearId)return -nearEye-1;
    if(farWidth>0){
      const dx=shift*.46,fx=far+(sx-xu*dx-far)/farWidth,fy=sy-yu*dx;
      const eye=ink(active,scale*fx,scale*fy);
      if(eye>=0&&mask[eye/4]===farId)return -eye-1;
    }
    return base+1;
  }
  function width(angle,sideAngle){
    const rad=Math.PI/180;
    // The eyes lie on opposite sides of the facial midline. The far eye
    // passes the silhouette before the camera reaches a true profile.
    const maxLongitude=Math.min(longitude,(90-sideAngle)*rad*.85);
    return clamp(Math.cos(angle*rad+maxLongitude)/Math.cos(sideAngle*rad+maxLongitude));
  }
  function deposit(out,dst,code,live){
    if(!code)return;
    const tex=code<0?(live?.texture??exp):skin,i=Math.abs(code)-1;
    overPixel(out,dst,tex.rgba,i);
  }
  function plate(phase,farWidth,includeInk=true){
    const rgba=new Uint8ClampedArray(skin.rgba.length);
    for(let y=0;y<skin.h;y++)for(let x=0;x<skin.w;x++){
      deposit(rgba,4*(y*skin.w+x),sample((x+.5)/skin.w,(y+.5)/skin.h,phase,farWidth,includeInk));
    }
    return {w:skin.w,h:skin.h,rgba};
  }
  return {sample,deposit,plate,width};
}
