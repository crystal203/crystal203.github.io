// Sub-texel correspondence for details between the hand-placed landmarks.
// Estimate it once in the common anatomical UV domain. Each direction maps
// to its own original atlas, including the asymmetric left-facing artwork.
const w=56,h=44;
const limit=(v,max)=>Math.min(max,Math.max(0,v));
export function atlasUV(part,u,v,result){
  const fx=limit(u*part.nx,part.nx-1e-7),fy=limit(v*part.ny,part.ny-1e-7);
  const x=Math.floor(fx),y=Math.floor(fy),dx=fx-x,dy=fy-y;
  const base=2*(y*(part.nx+1)+x),stride=2*(part.nx+1),uv=part.uvs;
  const mid=dx>dy?base+2:base+stride,end=base+stride+2;
  const am=Math.abs(dx-dy),ae=Math.min(dx,dy),ab=1-am-ae;
  result[0]=ab*uv[base]+am*uv[mid]+ae*uv[end];
  result[1]=ab*uv[base+1]+am*uv[mid+1]+ae*uv[end+1];
}
function features(part){
  const img=new Float32Array(w*h*3),uv=[0,0],tex=part.tex;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    atlasUV(part,(x+.5)/w,(y+.5)/h,uv);
    const src=4*(limit(Math.floor(tex.h*uv[1]),tex.h-1)*tex.w+limit(Math.floor(tex.w*uv[0]),tex.w-1));
    const dst=3*(y*w+x),c=tex.rgba,alpha=c[src+3]/255;
    img[dst]=(.25*c[src]+.5*c[src+1]+.25*c[src+2])*alpha;
    img[dst+1]=(c[src]-c[src+2])*alpha;img[dst+2]=alpha*180;
  }
  return img;
}
function match(a,b){
  const n=w*h,flow=new Float32Array(n*2),best=new Float32Array(n).fill(Infinity);
  const summed=new Float32Array((w+1)*(h+1)),stride=w+1;
  // A summed-area table scores a 5x5 patch for every displacement. The
  // small motion prior prevents a repeated hair highlight stealing a match.
  for(let dy=-4;dy<=4;dy++)for(let dx=-4;dx<=4;dx++){
    for(let y=0;y<h;y++){
      let row=0;
      for(let x=0;x<w;x++){
        const i=3*(y*w+x),j=3*(limit(y+dy,h-1)*w+limit(x+dx,w-1));
        row+=Math.min(95,Math.abs(a[i]-b[j])+.6*Math.abs(a[i+1]-b[j+1])+Math.abs(a[i+2]-b[j+2]));
        summed[(y+1)*stride+x+1]=row+summed[y*stride+x+1];
      }
    }
    for(let y=2;y<h-2;y++)for(let x=2;x<w-2;x++){
      const i=y*w+x,l=(y-2)*stride+x-2,r=(y+3)*stride+x-2;
      const cost=(summed[r+5]-summed[r]-summed[l+5]+summed[l])/25+.7*(dx*dx+dy*dy);
      if(cost<best[i]){best[i]=cost;flow[2*i]=dx;flow[2*i+1]=dy;}
    }
  }
  return flow;
}
export function detailFlow(first,second){
  const a=features(first),b=features(second),f=match(a,b),r=match(b,a);
  const motion=new Float32Array(w*h*2),raw=new Float32Array(w*h*2);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const p=2*(y*w+x),dx=f[p],dy=f[p+1];
    const q=2*(limit(y+dy,h-1)*w+limit(x+dx,w-1));
    const trust=1/(1+.35*((dx+r[q])**2+(dy+r[q+1])**2));
    raw[p]=trust*(dx-r[q])*.5;raw[p+1]=trust*(dy-r[q+1])*.5;
  }
  for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
    const p=2*(y*w+x);
    for(let j=-1;j<=1;j++)for(let i=-1;i<=1;i++){
      const q=p+2*(j*w+i),weight=(2-Math.abs(i))*(2-Math.abs(j))/16;
      motion[p]+=weight*raw[q]/w;motion[p+1]+=weight*raw[q+1]/h;
    }
  }
  return motion;
}
export function displace(flow,u,v,out){
  const x=limit(u*w-.5,w-1.000001),y=limit(v*h-.5,h-1.000001);
  const ix=Math.floor(x),iy=Math.floor(y),dx=x-ix,dy=y-iy,i=2*(iy*w+ix);
  for(let k=0;k<2;k++)out[k]=(1-dy)*((1-dx)*flow[i+k]+dx*flow[i+2+k])
    +dy*((1-dx)*flow[i+2*w+k]+dx*flow[i+2*w+2+k]);
}

// At the hard switch, align small ink boundaries still missed by the
// anatomical mesh. Fit offsets in the oblique atlas once. Colours always
// come from the selected attachment at render time.
export function midpointFit(a,b,flow,phase){
  const raw=new Float32Array(w*h*2),field=new Float32Array(raw.length);
  const au=[0,0],bu=[0,0],delta=[0,0];
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const u=(x+.5)/w,v=(y+.5)/h,p=2*(y*w+x);
    if(flow)displace(flow,u,v,delta);
    atlasUV(a,u-phase*delta[0],v-phase*delta[1],au);
    atlasUV(b,u+(1-phase)*delta[0],v+(1-phase)*delta[1],bu);
    const ax=limit(Math.floor(au[0]*a.tex.w),a.tex.w-1),ay=limit(Math.floor(au[1]*a.tex.h),a.tex.h-1);
    const idx=4*(ay*a.tex.w+ax),rgba=a.tex.rgba,other=b.tex.rgba;
    const bx=bu[0]*b.tex.w,by=bu[1]*b.tex.h;
    let best=Infinity;
    for(let j=Math.max(0,Math.floor(by)-2);j<=Math.min(b.tex.h-1,Math.floor(by)+2);j++)
      for(let i=Math.max(0,Math.floor(bx)-2);i<=Math.min(b.tex.w-1,Math.floor(bx)+2);i++){
        const q=4*(j*b.tex.w+i);
        const dx=Math.max(i+.12-bx,Math.min(0,i+.88-bx)),dy=Math.max(j+.12-by,Math.min(0,j+.88-by));
        const d=22*(dx*dx+dy*dy)+Math.abs(rgba[idx+3]-other[q+3])
          +(rgba[idx+3]&&other[q+3]?Math.abs(rgba[idx]-other[q])*.34+Math.abs(rgba[idx+1]-other[q+1])*.45+Math.abs(rgba[idx+2]-other[q+2])*.21:0);
        if(d<best){best=d;raw[p]=dx/b.tex.w;raw[p+1]=dy/b.tex.h;}
      }
  }
  for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
    const i=2*(y*w+x);
    for(let k=0;k<2;k++)field[i+k]=(4*raw[i+k]+raw[i-2+k]+raw[i+2+k]+raw[i-2*w+k]+raw[i+2*w+k])/8;
  }
  return field;
}
