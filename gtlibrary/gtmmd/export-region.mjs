const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));

export function bindExportRegion(element,onEdit,signal){
  const stage=element('stage'),canvas=element('actor'),box=element('crop-box');
  const edit=element('edit-crop'),controls=element('crop-controls');
  const fields={x:element('crop-x'),y:element('crop-y'),width:element('crop-width'),height:element('crop-height')};
  let width=460,height=370,selection=null,editing=false,drag;
  const full=()=>({x:0,y:0,width,height});
  const region=()=>selection??full();
  function sync(){
    const current=region();
    box.hidden=!selection&&!editing;
    box.style.left=current.x/width*100+'%';box.style.top=current.y/height*100+'%';
    box.style.width=current.width/width*100+'%';box.style.height=current.height/height*100+'%';
    for(const [key,input] of Object.entries(fields))input.value=current[key];
    const scale=Number(element('size').value),video=['mp4','mov'].includes(element('format').value);
    const size=value=>video?Math.ceil(value*scale/2)*2:value*scale;
    element('output-size').value=size(current.width)+' × '+size(current.height);
  }
  function set(next){
    const w=clamp(Math.round(next.width),1,width),h=clamp(Math.round(next.height),1,height);
    selection={width:w,height:h,x:clamp(Math.round(next.x),0,width-w),y:clamp(Math.round(next.y),0,height-h)};
    if(w===width&&h===height)selection=null;
    sync();
  }
  function setEditing(value){
    editing=value;drag=null;
    if(editing)onEdit();
    controls.hidden=!editing;
    edit.setAttribute('aria-pressed',String(editing));
    stage.classList.toggle('crop-mode',editing);
    sync();
  }
  function local(event){
    const bounds=canvas.getBoundingClientRect();
    return {x:clamp((event.clientX-bounds.left)*width/bounds.width,0,width),
      y:clamp((event.clientY-bounds.top)*height/bounds.height,0,height)};
  }
  stage.addEventListener('pointerdown',event=>{
    if(!editing||event.button!==0)return;
    const point=local(event),corner=event.target.dataset.cropCorner,start=region();
    const inside=selection&&point.x>=start.x&&point.x<=start.x+start.width&&point.y>=start.y&&point.y<=start.y+start.height;
    drag={id:event.pointerId,point,corner,mode:corner?'resize':inside?'move':'draw',start};
    stage.setPointerCapture(event.pointerId);
    event.preventDefault();event.stopImmediatePropagation();
  },{capture:true,signal});
  stage.addEventListener('pointermove',event=>{
    if(!drag||drag.id!==event.pointerId)return;
    event.preventDefault();event.stopImmediatePropagation();
    const {point,start,mode,corner}=drag;
    const next=local(event),dx=next.x-point.x,dy=next.y-point.y;
    if(mode==='move'){set({...start,x:start.x+dx,y:start.y+dy});return;}
    if(mode==='draw'){
      if(Math.abs(dx)+Math.abs(dy)>2)set({x:Math.min(point.x,next.x),y:Math.min(point.y,next.y),width:Math.abs(dx),height:Math.abs(dy)});
      return;
    }
    const right=start.x+start.width,bottom=start.y+start.height;
    const left=corner.includes('w')?clamp(start.x+dx,0,right-1):start.x;
    const top=corner.includes('n')?clamp(start.y+dy,0,bottom-1):start.y;
    set({x:left,y:top,width:(corner.includes('e')?clamp(right+dx,left+1,width):right)-left,
      height:(corner.includes('s')?clamp(bottom+dy,top+1,height):bottom)-top});
  },{capture:true,signal});
  stage.addEventListener('lostpointercapture',()=>{drag=null;},{signal});
  stage.addEventListener('keydown',event=>{
    if(!editing||event.key!=='Escape')return;
    setEditing(false);event.stopImmediatePropagation();
  },{capture:true,signal});
  for(const [key,input] of Object.entries(fields))input.onchange=()=>{
    if(Number.isFinite(input.valueAsNumber))set({...region(),[key]:input.valueAsNumber});
    else sync();
  };
  edit.onclick=()=>setEditing(!editing);
  element('reset-crop').onclick=()=>{selection=null;sync();};
  function snapshot(){
    return selection&&{x:selection.x/width,y:selection.y/height,width:selection.width/width,height:selection.height/height};
  }
  function restore(saved){
    if(saved)set({x:saved.x*width,y:saved.y*height,width:saved.width*width,height:saved.height*height});
    else{selection=null;sync();}
  }
  return {region,setEditing,snapshot,restore,sync,resize(nextWidth,nextHeight){
    const saved=snapshot();
    width=nextWidth;height=nextHeight;
    restore(saved);
  }};
}
