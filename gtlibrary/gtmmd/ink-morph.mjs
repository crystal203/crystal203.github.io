import {overPixel} from './pixel-composite.mjs';
// Morph the boundaries between ink, iris, skin and hair colours in their
// registered UVs. RGBA averaging at an eyelid creates two grey eyelids.
// A signed-distance competition gives the intermediate frame one boundary.
const colours=[
  0,0xd1fffb,0xaee2f7,0x89c6ed,0x799ec8,0x637ba2,0x525a84,
  0xfff0d8,0xf6e1ce,0xf6d3c1,0xf2be99,0xeb977e,0xba6e5e,
  0x35202a,0xa50a50,0xdb1980,0xc16b36,
  0xfcf9ff,0xcfcde4,0xa9a8c4,0x79758e,0x171522,0x6a2630,
  0xbd3446,0xc38e37,0xfade5b
];
const count=colours.length, radius=6;
export const inkClassCount=count;
const rgb=colours.map(c=>[c>>16,(c>>8)&255,c&255]);
function ink(rgba,idx,palette,cutout){
  if(rgba[idx+3]<(cutout?128:1))return 0;
  let best=Infinity,klass=0;
  for(let k=1;k<count;k++){
    const [r,g,b]=palette[k];
    const d=(rgba[idx]-r)**2+(rgba[idx+1]-g)**2+(rgba[idx+2]-b)**2;
    if(d<best){best=d;klass=k;}
  }
  return klass;
}
export function prepareInk(tex,palette=rgb,cutout=false){
  if(tex.ink)return;
  const {w,h,rgba}=tex,n=w*h;
  const classes=new Uint8Array(n),distance=new Float32Array(n*count),nearest=new Int16Array(n*count);
  distance.fill(radius*radius);nearest.fill(-1);
  for(let i=0;i<n;i++)classes[i]=ink(rgba,i*4,palette,cutout);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const source=y*w+x,k=classes[source];
    for(let j=Math.max(0,y-radius);j<=Math.min(h-1,y+radius);j++){
      for(let i=Math.max(0,x-radius);i<=Math.min(w-1,x+radius);i++){
        const dst=(j*w+i)*count+k,sq=(j-y)**2+(i-x)**2;
        if(sq<distance[dst]){distance[dst]=sq;nearest[dst]=source;}
      }
    }
  }
  for(let i=0;i<n;i++){
    const start=i*count,inside=classes[i],x=i%w,y=Math.floor(i/w);
    distance[start]=Math.min(distance[start],Math.min(x+1,w-x,y+1,h-y)**2);
    let outside=radius*radius;
    for(let k=0;k<count;k++)if(k!==inside)outside=Math.min(outside,distance[start+k]);
    for(let k=0;k<count;k++)distance[start+k]=k===inside?Math.sqrt(outside)-.5:.5-Math.sqrt(distance[start+k]);
  }
  tex.ink={classes,distance,nearest,cutout};
}
function fieldSample(tex,u,v,f,buf){
  // At the original plates preserve native square texels. Between plates
  // sample the feature boundaries continuously at display resolution.
  const x=Math.min(tex.w-1,Math.max(0,u*tex.w-.5)),y=Math.min(tex.h-1,Math.max(0,v*tex.h-.5));
  const i=Math.floor(x),j=Math.floor(y),p=j*tex.w+i,q=j*tex.w+Math.min(i+1,tex.w-1);
  const s=Math.min(j+1,tex.h-1)*tex.w+i,r=s+q-p;
  const center=Math.round(y)*tex.w+Math.round(x),dx=x-i,dy=y-j;
  const d=tex.ink.distance,wx=(1-dx)*f,ex=dx*f;
  for(let k=0;k<count;k++){
    buf[k]=d[center*count+k]*(1-f)+(d[p*count+k]*wx+d[q*count+k]*ex)*(1-dy)
      +(d[s*count+k]*wx+d[r*count+k]*ex)*dy;
  }
  return center;
}
const first=new Float32Array(count),second=new Float32Array(count);
export function morphInk(out,dst,a,b,u,v,bu,bv,t){
  const f=Math.min(.28,2*Math.min(t,1-t));
  const ai=fieldSample(a,u,v,f,first),bi=fieldSample(b,bu,bv,f,second);
  let winner=0,best=-Infinity;
  for(let k=0;k<count;k++){
    const d=(1-t)*first[k]+t*second[k];
    if(d>best&&(k===0||a.ink.nearest[ai*count+k]>=0||b.ink.nearest[bi*count+k]>=0)){winner=k;best=d;}
  }
  if(!winner)return;
  const ia=a.ink.nearest[ai*count+winner],ib=b.ink.nearest[bi*count+winner];
  // Take a real ink colour inside the winning region; only its boundary
  // interpolates. Thus even thin lashes and pale cape trims remain opaque.
  const useB=ia<0||(ib>=0&&t>.5);
  const source=useB?b:a,sourceIndex=useB?ib:ia;
  const alpha=ia>=0&&ib>=0?(1-t)*a.rgba[4*ia+3]+t*b.rgba[4*ib+3]:source.rgba[4*sourceIndex+3];
  overPixel(out,dst,source.rgba,4*sourceIndex,source.ink.cutout?255:alpha);
}
