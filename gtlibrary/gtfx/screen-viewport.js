/** The arena supplies its real viewport ratio to ScreenEffectObject.
 * Asset previews without that fitting mode retain their authored frame ratio.
 */
export function screenEffectViewport(camera,fields){
 const frameAspect=fields.baseAspect||2.08,actualAspect=(camera.right-camera.left)/(camera.top-camera.bottom);
 const ratio=actualAspect/frameAspect;
 if(camera.userData?.screenEffectFit==='stretch')return {aspect:actualAspect,orthographicSize:camera.top,fit:1,actualAspect,frameAspect};
 const fit=Math.min(1,ratio);
 return {aspect:frameAspect,orthographicSize:camera.top*fit,fit,actualAspect,frameAspect};
}

export function screenMeshCoverage(bounds,camera,edge){
 const fit=(min,max,visibleMin,visibleMax)=>{
  const size=max-min,visibleSize=visibleMax-visibleMin;
  if(size<=1e-6)return {scale:1,offset:0};
  const targetSize=Math.max(size,visibleSize*1.002),scale=targetSize/size,center=(min+max)/2;
  const fittedCenter=Math.min(visibleMin+targetSize/2,Math.max(visibleMax-targetSize/2,center));
  return {scale,offset:fittedCenter-center*scale};
 };
 const x=fit(bounds.min.x,bounds.max.x,camera.left,camera.right);
 const {min,max}=bounds;
 if((edge==='bottom'||edge==='top')&&max.y-min.y>1e-6){
  const margin=(camera.top-camera.bottom)*.001;
  const bottom=edge==='bottom'?Math.min(min.y,camera.bottom-margin):min.y;
  const top=edge==='top'?Math.max(max.y,camera.top+margin):max.y;
  const scale=(top-bottom)/(max.y-min.y);
  return {x,y:{scale,offset:bottom-min.y*scale}};
 }
 return {x,y:fit(min.y,max.y,camera.bottom,camera.top)};
}
