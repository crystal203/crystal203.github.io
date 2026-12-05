// Straight-alpha source-over for Spine atlas pixels. The angular interpolator
// chooses one registered ink sample; its material can still transmit the face.
export function overPixel(out,dst,src,idx,alpha=src[idx+3]){
  if(alpha<=0)return;
  if(alpha>=255||out[dst+3]===0){
    out[dst]=src[idx];out[dst+1]=src[idx+1];out[dst+2]=src[idx+2];out[dst+3]=alpha;
    return;
  }
  const behind=out[dst+3]*(1-alpha/255),total=alpha+behind;
  for(let k=0;k<3;k++)out[dst+k]=(alpha*src[idx+k]+behind*out[dst+k])/total;
  out[dst+3]=total;
}
