/*
 * Secondary Hana head attachments derived from native artwork. In Yuze's
 * spin the second head is 28x27 versus 27x24, while its expression is 7x9
 * versus 12x9. The face narrows; the skull keeps its volume. These guides
 * follow that construction with Hana's own bangs, eyelid, cheek and bob.
 */
const clamp=t=>Math.max(0,Math.min(1,t));
const smooth=t=>clamp(t)**2*(3-2*clamp(t));
const lerp=(a,b,t)=>a+(b-a)*t;
function linear(x,from,to){
  let i=1;
  while(i<from.length-1&&x>from[i])i++;
  return lerp(to[i-1],to[i],(x-from[i-1])/(from[i]-from[i-1]));
}
function sample(tex,x,y,sign=1){
  if(x<0||x>=tex.w||y<0||y>=tex.h)return -1;
  const sx=sign>0?Math.floor(x):tex.w-1-Math.floor(x);
  return 4*(Math.floor(y)*tex.w+sx);
}
function copy(out,i,tex,j){
  if(j>=0&&tex.rgba[j+3])out.set(tex.rgba.subarray(j,j+4),i);
}
const profileCols=[0,7,12,15,18,20.5,23.5,27,30,33];
const crown=[0,7,12,15.5,18.7,21.3,24.3,28.2,31,34];
const cheek=[0,7,13.5,18.5,22,24.4,26.2,28.8,31,34];
const rearCols=[0,5,11,17,23,29,35];
const rearTurn=[0,3.7,8.3,13.5,20.4,26.3,33];
function make(w,h,left,top,sign){
  return {w,h,rgba:new Uint8ClampedArray(w*h*4),left:sign>0?left:-left-w,top};
}
const at=(tex,x,y,sign)=>4*(y*tex.w+(sign>0?x:tex.w-1-x));
// The silhouette is decided separately from which side supplies the paint.
// Find a valid texel on this scanline when a projected hair tip falls beyond
// the sampled plate. A transparent rectangle must never cut into the skull.
function covered(tex,x,y,sign){
  const sy=Math.max(0,Math.min(tex.h-1,Math.floor(y)));
  const sx=Math.max(0,Math.min(tex.w-1,Math.floor(x)));
  for(let d=0;d<tex.w;d++){
    for(const i of [sx-d,sx+d]){
      if(i<0||i>=tex.w)continue;
      const j=at(tex,i,sy,sign);
      if(tex.rgba[j+3])return j;
    }
  }
  return -1;
}
export function hanaHeadCels(blank,expression,back,sign){
  const scale=expression.pixelScale??1;
  const profile=make(34,26,-17.3,23.5,sign);
  for(let y=0;y<profile.h;y++){
    const row=y+.5,f=smooth((row-6)/9);
    const target=crown.map((x,i)=>lerp(x,cheek[i],f));
    for(let x=0;x<profile.w;x++){
      const col=x+.5,srcX=linear(col,target,profileCols);
      // Keep the round cheek and the flat chibi jaw from the original plate.
      // Only the rear bob grows downwards on the turned side.
      const srcY=row-.85*smooth((row-14)/9)*(1-smooth((col-8)/14));
      const dst=at(profile,x,y,sign);
      copy(profile.rgba,dst,blank,sample(blank,srcX,srcY,sign));
      if(!profile.rgba[dst+3])continue;
      // A single original near eye. Keep its native height, line weight and
      // highlight; place the mouth separately below the cheek.
      const ey=srcY-12,ex=col-19.5;
      if(ey>=0&&ey<8&&ex>=0&&ex<6.5)copy(profile.rgba,dst,expression,sample(expression,ex*scale,ey*scale,sign));
      if(ey>=8)copy(profile.rgba,dst,expression,sample(expression,(col-19.2)*scale,ey*scale,sign));
    }
  }
  const rear=make(33,26,-16.5,23.8,sign);
  for(let y=0;y<rear.h;y++){
    const v=(y+.5)/rear.h,lower=smooth((v-.18)/.56),target=rearCols.map((x,i)=>lerp(x*33/35,rearTurn[i],lower));
    for(let x=0;x<rear.w;x++){
      const col=x+.5,u=col/rear.w,dst=at(rear,x,y,sign);
      const bx=linear(col,target,rearCols),by=y+.5+(u-.5)*2.1*lower;
      copy(rear.rgba,dst,back,sample(back,bx,by,sign));
      if(!rear.rgba[dst+3]||v<.39||u<.68)continue;
      // The advancing temple is a lock sampled from the hairward side of
      // the native fringe. The cheek and the eye are fully covered here.
      const j=sample(blank,5.5+10*(u-.68)/.32,y-.5,sign);
      if(j>=0&&blank.rgba[j]<blank.rgba[j+2])copy(rear.rgba,dst,blank,j);
    }
  }
  const passing=make(34,26,-17,23.6,sign);
  const n=passing.w*passing.h,right=new Uint8ClampedArray(4*n),left=new Uint8ClampedArray(4*n);
  const cost=new Float32Array(n),parent=new Int8Array(n);
  for(let y=0;y<passing.h;y++)for(let x=0;x<passing.w;x++){
    const col=x+.5,row=y+.5,i=y*passing.w+x,dst=4*i;
    const faceX=linear(col,[0,8,18,23,26,30,34],[0,7,13,18,22,27,34]);
    const bx=linear(col,[0,10,24,34],[0,11,26,33]);
    copy(right,dst,profile,covered(profile,faceX,row,sign));
    copy(left,dst,rear,covered(rear,bx,row,sign));
    // Quilt along a low-contrast route through the temple. Keep the seam
    // hairward of the near iris and constrain adjacent rows to one texel.
    // The temple covers the inner eye first, then the jaw. Curve the
    // overlap towards the cheek so a whole upright face cannot slide on top.
    const aim=22.4+3.8*smooth((row-7)/10)+3.1*smooth((row-17)/6);
    const mismatch=Math.abs(left[dst]-right[dst])+Math.abs(left[dst+1]-right[dst+1])+Math.abs(left[dst+2]-right[dst+2]);
    const local=.18*mismatch+6*(col-aim)**2;
    if(!y){cost[i]=local;continue;}
    let step=0,best=cost[i-passing.w];
    for(const s of [-1,1])if(x+s>=0&&x+s<passing.w&&cost[i-passing.w+s]+2<best){
      step=s;best=cost[i-passing.w+s]+2;
    }
    cost[i]=local+best;parent[i]=step;
  }
  let seam=0,last=n-passing.w;
  for(let x=1;x<passing.w;x++)if(cost[last+x]<cost[last+seam])seam=x;
  for(let y=passing.h-1;y>=0;y--){
    for(let x=0;x<passing.w;x++){
      const dst=at(passing,x,y,sign),src=4*(y*passing.w+x);
      if(!profile.rgba[dst+3])continue;
      const paint=x<seam?left:right;
      passing.rgba.set(paint.subarray(src,src+4),dst);
    }
    seam+=parent[y*passing.w+seam];
  }
  return {profile,passing,rear};
}
