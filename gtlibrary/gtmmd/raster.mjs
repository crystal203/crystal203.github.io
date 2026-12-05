import {overPixel} from './pixel-composite.mjs';
import {drive,motionOrder} from './rig.mjs';
import {drawTurn} from './turn-views.mjs';
import {drawAuto} from './auto-turn.mjs';

// Unpack an atlas region into its on-screen bind orientation once. Spine UVs
// include texture packing rotation and any reflection of the source sprite.
export function preparePart(part,image){
  const [a,b,c]=part.corners.map(i=>2*i),uv=part.a.uvs;
  const du=[uv[b]-uv[a],uv[b+1]-uv[a+1]],dv=[uv[c]-uv[a],uv[c+1]-uv[a+1]];
  const size=d=>Math.max(1,Math.round(Math.hypot(d[0]*image.width,d[1]*image.height)));
  const w=size(du),h=size(dv),rgba=new Uint8ClampedArray(w*h*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const u=(x+.5)/w,v=(y+.5)/h;
    const sx=Math.floor((uv[a]+u*du[0]+v*dv[0])*image.width);
    const sy=Math.floor((uv[a+1]+u*du[1]+v*dv[1])*image.height);
    const src=(sy*image.width+sx)*4;
    rgba.set(image.data.subarray(src,src+4),4*(y*w+x));
  }
  const colors=[part.slot.color,part.a.color].filter(Boolean);
  const tint=['r','g','b','a'].map(k=>colors.reduce((v,c)=>v*c[k],1));
  if(tint.some(v=>v!==1))for(let i=0;i<rgba.length;i++)rgba[i]*=tint[i%4];
  part.tex={w,h,rgba};
}
function drawNative(out,p,ox,oy,scale,tex=p.tex){
  const [a,b,c]=p.corners.map(i=>2*i),q=p.verts;
  const x=(ox+q[a])*scale,y=(oy-q[a+1])*scale;
  const ux=(q[b]-q[a])*scale,uy=(q[a+1]-q[b+1])*scale;
  const vx=(q[c]-q[a])*scale,vy=(q[a+1]-q[c+1])*scale;
  const det=ux*vy-uy*vx;
  if(Math.abs(det)<1e-9)return;
  const x0=Math.max(0,Math.floor(x+Math.min(ux,0)+Math.min(vx,0)));
  const x1=Math.min(out.width,Math.ceil(x+Math.max(ux,0)+Math.max(vx,0)));
  const y0=Math.max(0,Math.floor(y+Math.min(uy,0)+Math.min(vy,0)));
  const y1=Math.min(out.height,Math.ceil(y+Math.max(uy,0)+Math.max(vy,0)));
  for(let py=y0;py<y1;py++)for(let px=x0;px<x1;px++){
    const dx=px+.5-x,dy=py+.5-y;
    const u=(dx*vy-dy*vx)/det,v=(ux*dy-uy*dx)/det;
    if(u<0||u>=1||v<0||v>=1)continue;
    const src=4*(Math.floor(v*tex.h)*tex.w+Math.floor(u*tex.w));
    overPixel(out.data,4*(py*out.width+px),tex.rgba,src);
  }
}
export function render(out,solution,ox,oy,scale=1,mode='morph',includeLayer){
  const index=[0,solution.sideAngle,180].findIndex(a=>Math.abs(a-solution.yaw)<1e-9);
  if(index<0){
    if(solution.rigs[0].skin==='hana_5')drawTurn(out,solution,ox*scale,oy*scale,scale,mode,includeLayer);
    else drawAuto(out,solution,ox,oy,scale,mode,false,includeLayer);
    return;
  }
  const rig=solution.rigs[index];
  drive(rig,solution.points);
  const layers=[...rig.parts.values()].map(p=>({p,rank:p.rank+motionOrder(p,solution.depths)}));
  layers.sort((a,b)=>a.rank-b.rank);
  out.data.fill(0);
  for(const {p} of layers)if(!includeLayer||includeLayer(p.key))drawNative(out,p,ox,oy,scale,solution.faceTextures?.get(p));
}
