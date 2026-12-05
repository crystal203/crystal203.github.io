const storageKey='mmd-stage';
const layoutKey='mmd-stage-layout';
const initial=()=>({x:0,y:0,scale:100});
const clamp=(value,min,max)=>Math.min(max,Math.max(min,value));

export function stageCompositor(view){
  const {x,y,width:logicalWidth,height:logicalHeight,sceneWidth,sceneHeight,scale}=view;
  const width=logicalWidth*scale,height=logicalHeight*scale;
  const canvas=document.createElement('canvas'),actor=document.createElement('canvas');
  canvas.width=actor.width=width;canvas.height=actor.height=height;
  const context=canvas.getContext('2d',{willReadFrequently:true}),foreground=actor.getContext('2d');
  const offsetX=x+(logicalWidth-sceneWidth)/2,offsetY=y+(logicalHeight-sceneHeight)/2;
  return {
    draw(pixels,stage,time,shadow){
      context.clearRect(0,0,width,height);
      if(stage?.render){
        const background={...stage.background,x:stage.background.x-offsetX,y:stage.background.y-offsetY};
        context.drawImage(stage.render(time,width,height,logicalWidth,logicalHeight,background),0,0);
      }
      if(pixels){
        if(shadow){
          // Place the shadow on the fixed ground plane, beneath the animated feet.
          context.save();
          context.translate((shadow.x-x)*scale,(shadow.y-y)*scale);
          context.scale(shadow.radius*scale,shadow.radius*scale*.25);
          const tone=context.createRadialGradient(0,0,0,0,0,1);
          tone.addColorStop(0,'#080b11a0');
          tone.addColorStop(.5,'#080b1178');
          tone.addColorStop(1,'#080b1100');
          context.fillStyle=tone;
          context.fillRect(-1,-1,2,2);
          context.restore();
        }
        foreground.putImageData(pixels,0,0);
        context.drawImage(actor,0,0);
      }
      return canvas;
    },
    pixels(){return context.getImageData(0,0,width,height).data;}
  };
}

export function bindStage(element,signal,invalidate,onEdit){
  const stage=element('stage'),target=element('stage-layer'),edit=element('edit-stage');
  const controls=element('stage-controls');
  const fields={x:element('stage-x'),y:element('stage-y'),scale:element('stage-scale')};
  let record=GTBridge.workspace.get(storageKey),runtime,render,loader,host,editing=false;
  const saved=GTBridge.workspace.get(layoutKey);
  const savedBackground=saved?.scene===record?.snapshot?saved?.layout.background:null;
  const layout={
    background:{...(savedBackground??record?.layout?.background??initial())},
    actor:{...(saved?.layout.actor??record?.layout?.actor??initial())},
    shadow:{...(saved?.layout.shadow??record?.layout?.shadow??initial())}
  };
  const layer=()=>layout[target.value];
  function sync(){
    target.querySelector('option[value=background]').disabled=!render;
    target.querySelector('option[value=shadow]').disabled=!element('dancer-shadow').checked;
    if(target.selectedOptions[0]?.disabled)target.value='actor';
    edit.setAttribute('aria-pressed',String(editing));
    stage.classList.toggle('is-editing',editing);
    controls.hidden=!editing;
    for(const [key,input] of Object.entries(fields))input.value=layer()[key];
  }
  function persist(){
    GTBridge.workspace.set(layoutKey,{scene:record?.snapshot,layout});
    invalidate();
  }
  function normalized(key,value){
    const bounded=key==='scale'?clamp(value,.1,10000):clamp(value,-1e7,1e7);
    return Math.round(bounded*10)/10;
  }
  function set(key,value){
    layer()[key]=normalized(key,value);
    fields[key].value=layer()[key];
  }
  for(const [key,input] of Object.entries(fields)){
    input.oninput=()=>{
      if(input.value!==''&&Number.isFinite(input.valueAsNumber)){
        layer()[key]=normalized(key,input.valueAsNumber);
        persist();
      }
    };
    input.onchange=()=>{input.value=layer()[key];};
  }
  target.onchange=sync;
  function setEditing(value){editing=value;if(editing)onEdit();sync();}
  edit.onclick=()=>setEditing(!editing);
  element('dancer-shadow').onchange=()=>{sync();invalidate();};
  element('reset-stage-layer').onclick=()=>{layout[target.value]=initial();sync();persist();};
  element('pick-stage').onclick=()=>{
    const current=record?{map:record.map,category:record.category}:{};
    GTBridge.navigate('map',current,{kind:'mmd-stage'});
  };
  function release(){
    loader?.abort();
    runtime?.dispose();
    host?.remove();
    runtime=render=loader=host=null;
  }
  element('clear-stage').onclick=()=>{
    release();
    record=null;layout.background=initial();
    GTBridge.workspace.set(storageKey,null);
    element('stage-name').textContent='';
    element('stage-status').hidden=true;
    element('clear-stage').hidden=true;
    sync();persist();
  };
  signal.addEventListener('abort',release,{once:true});
  return {
    async load(){
      if(!record?.snapshot)target.value='actor';
      sync();invalidate();
      if(!record?.snapshot)return;
      const saved=record;
      loader=new AbortController();
      const animationSignal=AbortSignal.any([signal,loader.signal]);
      GTI18n.setText(element('stage-name'),record.title||record.map);
      element('clear-stage').hidden=false;
      const status=element('stage-status');
      GTI18n.setText(status,'正在载入舞台…');
      status.classList.remove('error');
      status.hidden=false;
      host=document.createElement('div');
      host.className='stage-engine';
      host.setAttribute('aria-hidden','true');
      document.body.append(host);
      try{
        const {loadMapRuntime}=await import('../gtmap/load-map.js?v=live-stage');
        animationSignal.throwIfAborted();
        const loaded=await loadMapRuntime(host,saved.map,{signal:animationSignal,manual:true});
        if(animationSignal.aborted){loaded.runtime.dispose();return;}
        runtime=loaded.runtime;
        if(saved.snapshot.hash!==loaded.doc.sha256)throw Error('地图资源已更新，请重新取景');
        render=await runtime.stageRenderer(saved.snapshot,animationSignal);
        animationSignal.throwIfAborted();
        status.hidden=true;
        if(!editing)target.value='background';
        sync();invalidate();
      }catch(error){
        if(!animationSignal.aborted){release();throw error;}
      }
    },
    get editing(){return editing;},
    setEditing,
    sync,
    snapshot(){return {render,background:{...layout.background},actor:{...layout.actor},shadow:{...layout.shadow}};},
    begin(){return editing?{...layer()}:null;},
    move(origin,dx,dy){set('x',origin.x+dx);set('y',origin.y+dy);persist();},
    zoom(factor){set('scale',layer().scale*factor);persist();}
  };
}
