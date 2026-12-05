import {expressionParts} from './expression-parts.mjs';
// Register the original expression attachments before rendering their ink.
// Match the two eyes independently: the far iris travels fewer texels than
// the near one. The mouth has its own registration below the empty row.
import {mix,rad} from './motion.mjs';

const pairs=new WeakMap();
const rgbDelta=(a,b)=>{
  if(!a||!b)return a===b?0:1;
  return (Math.abs((a&255)-(b&255))*.32+Math.abs((a>>>8&255)-(b>>>8&255))*.48+
    Math.abs((a>>>16&255)-(b>>>16&255))*.20)/255;
};
function regions(tex){
  const {w,h,rgba}=tex;
  const pixels=new Uint32Array(rgba.buffer,rgba.byteOffset,w*h).slice();
  const labels=tex.labels??expressionParts(tex).labels;
  return [1,2,3].map(feature=>{
    const rows=Array.from({length:h},(_,y)=>pixels.slice(y*w,(y+1)*w)
      .map((ink,x)=>labels[y*w+x]===feature?ink:0));
    let xmin=w,xmax=0;
    for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(rows[y][x]){xmin=Math.min(xmin,x);xmax=Math.max(xmax,x+1);}
    if(xmin>=xmax)return {rows:[],pixels:0};
    const band=[];
    for(let y=0;y<h;y++){
      let start=xmin,end=xmax;
      while(start<end&&!rows[y][start])start++;
      while(end>start&&!rows[y][end-1])end--;
      if(start===end){start=xmin;end=xmax;}
      band.push({y:y/h,step:1/h,x:start/w,dx:1/w,inks:rows[y].slice(start,end)});
    }
    while(band.length&&!band[0].inks.some(Boolean))band.shift();
    while(band.length&&!band.at(-1).inks.some(Boolean))band.pop();
    const y0=Math.round(band[0].y*h),y1=Math.round(band.at(-1).y*h)+1;
    const inks=new Uint32Array((xmax-xmin)*(y1-y0));
    let count=0;
    for(let y=y0;y<y1;y++)for(let x=xmin;x<xmax;x++){
      const ink=rows[y][x];inks[(y-y0)*(xmax-xmin)+x-xmin]=ink;
      if(ink)count++;
    }
    return {rows:band,pixels:count,ink:inks,w:xmax-xmin,h:y1-y0,bounds:[xmin/w,y0/h,xmax/w,y1/h]};
  });
}
// Monotone dynamic time warping. Repeated matches subdivide a source
// texel's footprint; no source texel is duplicated at its native angle.
function match(a,b,cost){
  const w=a.length,h=b.length,d=new Float64Array(w*h),prev=new Uint8Array(w*h);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=y*w+x;
    let best=x&&y?d[i-w-1]:i===0?0:Infinity,step=0;
    if(x&&d[i-1]+.09<best){best=d[i-1]+.09;step=1;}
    if(y&&d[i-w]+.09<best){best=d[i-w]+.09;step=2;}
    d[i]=best+cost(a[x],b[y])+.08*Math.abs((x+.5)/w-(y+.5)/h);prev[i]=step;
  }
  const path=[],countsA=new Uint16Array(w),countsB=new Uint16Array(h);
  for(let x=w-1,y=h-1;;){
    path.push([x,y]);countsA[x]++;countsB[y]++;
    if(!x&&!y)break;
    const step=prev[y*w+x];if(step!==2)x--;if(step!==1)y--;
  }
  const usedA=new Uint16Array(w),usedB=new Uint16Array(h);
  return path.reverse().map(([x,y])=>({
    a:a[x],b:b[y],ax:x+usedA[x]++/countsA[x],bx:y+usedB[y]++/countsB[y],da:1/countsA[x],db:1/countsB[y]
  }));
}
function rowCost(a,b){
  let d=0;
  for(let i=0;i<5;i++){
    const u=(i+.5)/5;
    d+=rgbDelta(a.inks[Math.floor(u*a.inks.length)],b.inks[Math.floor(u*b.inks.length)]);
  }
  return d/5;
}
function inkRuns(a,b){
  const runs=[];
  for(const m of match(a.inks,b.inks,rgbDelta)){
    const last=runs.at(-1);
    if(last&&last.a===m.a&&last.b===m.b){last.aw+=m.da*a.dx;last.bw+=m.db*b.dx;}
    else runs.push({ax:a.x+m.ax*a.dx,bx:b.x+m.bx*b.dx,aw:m.da*a.dx,bw:m.db*b.dx,a:m.a,b:m.b});
  }
  // Two orders are possible inside a changing interval. Join like inks
  // across adjacent boundaries to avoid striping a small pupil.
  let costs=[0,0];
  const parent=[];
  for(let i=1;i<runs.length;i++){
    const prev=runs[i-1],cur=runs[i],next=[],choices=[];
    for(const start of [cur.a,cur.b]){
      const ab=costs[0]+rgbDelta(prev.b,start),ba=costs[1]+rgbDelta(prev.a,start);
      choices.push(ba<ab?1:0);next.push(Math.min(ab,ba));
    }
    parent[i]=choices;costs=next;
  }
  let order=costs[1]<costs[0]?1:0;
  for(let i=runs.length-1;i>=0;i--){runs[i].reversed=Boolean(order);if(i)order=parent[i][order];}
  return runs;
}
function registration(a,b){
  let targets=pairs.get(a);if(!targets){targets=new WeakMap();pairs.set(a,targets);}
  if(targets.has(b))return targets.get(b);
  const f=regions(a),s=regions(b),bands=[],patches=[];
  for(let k=0;k<f.length;k++){
    if(!f[k].pixels&&!s[k].pixels)continue;
    // Tiny features can lose a whole stroke when an empty row matches a
    // painted row. Carry the native stroke as a unit on interpolated bounds.
    if(f[k].pixels&&s[k].pixels&&(k===2||Math.min(f[k].pixels,s[k].pixels)<=7)){
      patches.push([f[k],s[k]]);continue;
    }
    const blank=rows=>rows.map(r=>({...r,inks:new Uint32Array(r.inks.length)}));
    const fa=f[k].pixels?f[k].rows:blank(s[k].rows),sb=s[k].pixels?s[k].rows:blank(f[k].rows);
    const rows=match(fa,sb,rowCost).map(({a,b,ax,bx,da,db})=>({
      ay:fa[0].y+ax*a.step,by:sb[0].y+bx*b.step,ah:da*a.step,bh:db*b.step,
      runs:inkRuns(a,b)
    }));
    bands.push(rows);
  }
  const result={bands,patches};targets.set(b,result);return result;
}
function axes(p){
  const [a,b,c]=p.corners.map(i=>2*i),q=p.verts;
  return [q[a],q[a+1],q[b]-q[a],q[b+1]-q[a+1],q[c]-q[a],q[c+1]-q[a+1]];
}
export function drawFrontExpression(out,solution,ox,oy,scale,mode,front,side){
  const {rigs,yaw,sideAngle}=solution,angle=Math.min(yaw,360-yaw);
  const a=front??rigs[0].parts.get('[base]face'),b=side??rigs[yaw>180?3:1].parts.get('[base]face');
  const t=Math.sin(rad(angle))/Math.sin(rad(sideAngle)),useSide=angle>=sideAngle/2;
  const qa=axes(a),qb=axes(b);
  const [cx,cy,ux,uy,vx,vy]=qa.map((x,i)=>mix(x,qb[i],t)),det=ux*vy-uy*vx;
  if(Math.abs(det)<1e-9)return;
  const hard=mode==='discrete',phase=angle/sideAngle;
  const squeeze=hard?Math.sin(Math.PI*phase)**4:0;
  const registered=registration(solution.faceTextures?.get(a)??a.tex,solution.faceTextures?.get(b)??b.tex);
  const patches=registered.patches.map(([from,to])=>({
    box:from.bounds.map((value,i)=>mix(value,to.bounds[i],t)),
    source:(hard?useSide:t>=.5)?to:from
  }));
  const bands=registered.bands.map(rows=>rows.map(r=>{
    // At a hard switch, allocate more of this row to inks that correspond
    // in both views. Compress conflicting edge texels, preserving the two
    // outer corners. Both halves still sample only their selected artwork.
    const widths=r.runs.map(k=>mix(k.aw,k.bw,t));
    const total=widths.reduce((a,b)=>a+b,0);
    const fitted=widths.map((w,i)=>w/(1+4*squeeze*rgbDelta(r.runs[i].a,r.runs[i].b)));
    const norm=total/fitted.reduce((a,b)=>a+b,0);
    let cursor=mix(r.runs[0].ax,r.runs[0].bx,t);
    const runs=r.runs.map((k,i)=>{
      const x=cursor,end=x+fitted[i]*norm;cursor=end;
      // Move the boundary between unmatched native colours through this
      // registered interval. Shared pupil and eyelid inks remain solid.
      if(!hard&&k.reversed)return {x,end,cut:mix(x,end,t),a:k.b,b:k.a};
      return {x,end,cut:hard?(useSide?x:end):mix(end,x,t),a:k.a,b:k.b};
    });
    return {y:mix(r.ay,r.by,t),end:mix(r.ay+r.ah,r.by+r.bh,t),runs};
  }));
  const rgba=new Uint32Array(out.data.buffer,out.data.byteOffset,out.width*out.height);
  const x0=Math.max(0,Math.floor((ox+cx+Math.min(0,ux)+Math.min(0,vx))*scale));
  const x1=Math.min(out.width,Math.ceil((ox+cx+Math.max(0,ux)+Math.max(0,vx))*scale));
  const y0=Math.max(0,Math.floor((oy-cy-Math.max(0,uy)-Math.max(0,vy))*scale));
  const y1=Math.min(out.height,Math.ceil((oy-cy-Math.min(0,uy)-Math.min(0,vy))*scale));
  for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){
    const dx=(x+.5)/scale-ox-cx,dy=oy-(y+.5)/scale-cy;
    const u=(dx*vy-dy*vx)/det,v=(ux*dy-uy*dx)/det;
    for(const band of bands){
      const row=band.find(r=>v>=r.y&&v<r.end);
      const run=row?.runs.find(k=>u>=k.x&&u<k.end);
      if(run){const ink=u<run.cut?run.a:run.b;if(ink)rgba[y*out.width+x]=ink;}
    }
    for(const {box,source} of patches){
      const [left,top,right,bottom]=box;
      if(u<left||u>=right||v<top||v>=bottom)continue;
      const i=Math.floor((u-left)*source.w/(right-left));
      const j=Math.floor((v-top)*source.h/(bottom-top));
      const ink=source.ink[j*source.w+i];
      if(ink)rgba[y*out.width+x]=ink;
    }
  }
}
