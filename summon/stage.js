// Orthographic sprite planes in the two perspective result cameras.
// All positions, pivots, sorting orders and AnimationClip times use prefab units.
const resultImages=new Map();
function resultImage(url){
  if(!resultImages.has(url)){
    resultImages.set(url,loadPicture(url));
  }
  return resultImages.get(url);
}
function mountStage(v,ids=[]){
  const hero=!v.type, scene=hero?STAGE.hero:STAGE.gear;
  const {mul,matrix,I,inverse,sample}=sceneMath;
  const token=epoch, winner=ids.indexOf(v.id)+1;
  overlay.innerHTML='<canvas class="resultScene full" width="1280" height="720"></canvas><div class="cast"></div>';
  const canvas=$('.resultScene'),ctx=canvas.getContext('2d'),cast=$('.cast');
  const nodes=structuredClone(scene.nodes), layers=[], actors=[], cues=[], shakes=[];
  const push=(order,paint)=>layers.push({order,paint});
  const paintable=img=>img?.naturalWidth>0||img?.classList?.contains('loaded');
  const clamp=x=>Math.min(1,Math.max(0,x));
  const atlas=sheetImages.items;
  const artBg=hero&&resultImage(portraitBackground(v));
  const sprite=key=>resultImage(STAGE.sprites[key]||THEATRE.sprites[key]);
  let t=0,focal,view;
  function point(m,x=0,y=0,z=0){
    const k=focal/Math.max(.01,m[14]+m[2]*x+m[6]*y+m[10]*z);
    return [640+k*(m[12]+m[0]*x+m[4]*y+m[8]*z),360-k*(m[13]+m[1]*x+m[5]*y+m[9]*z),k];
  }
  function local(n){
    const m=mul(view,n.world),[x,y,k]=point(m);
    ctx.setTransform(k*m[0],-k*m[1],-k*m[4],k*m[5],x,y);
  }
  function glow(x,y,r,color='#ffe38a'){
    const g=ctx.createRadialGradient(x,y,0,x,y,r);
    g.addColorStop(0,color);g.addColorStop(1,color+'00');
    ctx.fillStyle=g;ctx.fillRect(x-r,y-r,r*2,r*2);
  }
  function makeCanvas(id,setup,art=false){
    const c=document.createElement('canvas');
    c.width=art?1500:256;c.height=art?1160:256;
    c.stageActor=!art;c.stagePortrait=art;
    c.spineSkin=setup?.skin;
    c.dataset.track=String(id);
    cast.append(c);
    animateArt(c,id,false,setup?.pose||'idle');
    return c;
  }
  const art=hero&&makeCanvas(portraitId(v),null,true);
  function actor(path,id,role,height,layer,side=true,front=false){
    const n=nodes[path];
    const rig=path+(role==='little'?'/princess/spine_container':role==='princess'?'/spine_container':'');
    const a={role,side:side&&makeCanvas(id+'s',nodes[rig+'/spine_side']),front:front&&makeCanvas(id,nodes[rig+'/spine_front'])};
    if(role==='pet')a.back=makeCanvas(id+'b',nodes[rig+'/spine_back']);
    const nominee=role==='winner'||role==='other';
    a.source=a.side||a.front;
    actors.push(a);
    push(layer,()=>{
      if(!n.visible)return;
      const c=paintable(a.source)?a.source:a.side;
      if(!paintable(c))return;
      local(n);
      ctx.imageSmoothingEnabled=false;
      if(a.flip)ctx.scale(-1,1);
      ctx.fillStyle='#20133066';ctx.beginPath();ctx.ellipse(0,0,height*.31,height*.075,0,0,7);ctx.fill();
      const size=136/50;
      if(nominee)drawNominee(c,role==='winner',size);
      else ctx.drawImage(c,-size*.5,-size*.75,size,size);
    });
  }
  if(hero){
    ids.forEach((id,i)=>{
      const slot='stage/nominate/slot_'+(i+1),win=i+1===winner;
      nodes[slot+'/win'].on=win;nodes[slot+'/lose'].on=!win;
      actor(slot+(win?'/win':'/lose'),100000+id,win?'winner':'other',1.04,win?3:-1);
    });
    actor('stage/character/princess/princess',90010,'princess',.95,4,true,true);
    actor('stage/character/pet/pet_1/spine_container',90011,'pet',.64,5);
  }else{
    // Only appear and victory are bound to the player. The front-facing
    // setter_end GameObject is disabled and is absent from spineControllerSetters.
    actor('stage/center/spine_container_player',90012,'knight',1,6);
    actor('stage/center/spine_container_princess',90010,'little',.89,5);
  }
  // The search beam moves across five opaque silhouettes. The fanfare
  // reveals the selected slot and leaves a dark overlay on the others.
  const revealAt=NATIVE.events.result_character_epic.result_trumpet;
  function drawNominee(c,won,size){
    const opacity=t<revealAt?1:won?0:.68;
    if(opacity<1)ctx.drawImage(c,-size*.5,-size*.75,size,size);
    if(!opacity)return;
    ctx.globalAlpha=opacity;
    ctx.filter='brightness(0)';
    ctx.drawImage(c,-size*.5,-size*.75,size,size);
  }
  // Spine setters are enabled by the animation. Side tracks share their front atlas.
  for(const [path,key,curves] of scene.main.keys){
    const n=nodes[path];
    if(!n.on||(!n.setter&&!n.shake))continue;
    const at=curves[0].find(k=>k[4]===1)?.[0];
    if(at==null)continue;
    if(n.shake){shakes.push([at,...n.shake]);continue}
    const role=!hero?'knight':path.includes('setter_p_')?'princess':path.includes('setter_pet_')?'pet':'winner';
    cues.push({at,role,n});
  }
  if(hero){
    for(const [name,time] of [['ldle',.733],['lose',10.7]])
      cues.push({at:time,role:'other',n:nodes['script/setter_'+name+'/setter_lose_1']});
  }
  cues.sort((a,b)=>a.at-b.at);
  function poseActors(){
    for(const a of actors){
      const cue=cues.findLast(x=>x.role===a.role&&x.at<=t);
      if(!cue||cue===a.last)continue;
      a.last=cue;
      const {AnimationName:name,Direction:dir,EmotionName:face,Loop:loop}=cue.n.setter[0];
      a.source=dir===1&&a.back?a.back:dir===4&&a.front?a.front:a.side;
      a.flip=dir===8;
      const c=a.source;
      c.pendingPose=[name,!!loop,face,cue.n.speed];
      c.pose?.(...c.pendingPose);
    }
  }
  function drawItem(n,path){
    const actual=path==='stage/center/weapon/sprite';
    const rect=actual?GT.bank[v.icon]:STAGE.items[n.item];
    if(actual&&v.icon.startsWith('extra:')){
      const img=resultImage(GT.extra[v.icon.slice(6)]);
      if(img.naturalWidth){local(n);ctx.drawImage(img,-.32,-.32,.64,.64)}
      return;
    }
    if(!rect||!atlas.naturalWidth)return;
    const [,x,y,w,h,rotated]=rect;
    local(n);ctx.imageSmoothingEnabled=false;
    if(rotated)ctx.rotate(-Math.PI/2);
    const u=n.unit;
    ctx.drawImage(atlas,x,y,w,h,-w*u/2,-h*u/2,w*u,h*u);
  }
  const entries=Object.entries(nodes).filter(([path])=>path&&!path.startsWith('script')&&!path.startsWith('CUT_'));
  for(const [path,n] of entries){
    n.parent=nodes[path.slice(0,Math.max(0,path.lastIndexOf('/')))];
    if(n.img)sprite(n.img);
    if(n.item){push(n.layer,()=>{if(n.visible)drawItem(n,path)});continue}
    if(!n.img||path.startsWith('[cam]')||path==='fx/bg2')continue;
    const beam=n.img==='fx_spotlight',shine=n.img==='glow'||beam||n.img==='glow_podium';
    const search=path.startsWith('fx/spotlight_wait')||path.endsWith('/win/spotlight/spotlight');
    push(search?-2:n.layer,()=>{
      if(!n.visible)return;
      let opacity=n.opacity??n.color[3];
      if(path.endsWith('/win/spotlight/spotlight'))opacity=(.72-.48*clamp((t-8.65)*3))*clamp((t-8)*6);
      if(path.endsWith('/floor_spot'))opacity=.3;
      if(path.endsWith('/spot_floor'))opacity*=nodes['fx/spotlight_wait'].opacity;
      if(opacity<=.001)return;
      const img=sprite(path==='stage/black_smith'&&n.frame%2===0?'bs_2':n.img);
      if(!img.naturalWidth)return;
      local(n);
      ctx.globalAlpha=clamp(opacity);
      if(shine)ctx.globalCompositeOperation=beam?'screen':'lighter';
      ctx.scale(n.flip[0]?-1:1,n.flip[1]?-1:1);
      const [w,h]=n.size,[px,py]=n.pivot;
      ctx.imageSmoothingEnabled=shine||n.img==='blurline1';
      if(n.img==='glow'){
        ctx.scale(w,h);
        glow(0,0,.5,'#'+n.color.slice(0,3).map(x=>Math.round(x*255).toString(16).padStart(2,'0')).join(''));
      }else ctx.drawImage(img,-px*w,-(1-py)*h,w,h);
    });
  }
  nodes[''].world=I;nodes[''].visible=true;
  // Project the eleven rotating stencil cubes and clip the portrait to their silhouettes.
  const masks=entries.filter(([,n])=>n.radius).map(([,n])=>n);
  function silhouette(n){
    const m=mul(view,n.world),points=[];
    for(let i=0;i<8;i++)points.push(point(m,...[1,2,4].map(b=>(i&b?1:-1)*n.radius)));
    points.sort((a,b)=>a[0]-b[0]);
    function half(p){
      const edge=[];
      for(const x of p){
        while(edge.length>1){
          const a=edge.at(-2),b=edge.at(-1);
          if((b[0]-a[0])*(x[1]-a[1])>(b[1]-a[1])*(x[0]-a[0]))break;
          edge.pop();
        }
        edge.push(x);
      }
      return edge.slice(0,-1);
    }
    const hull=half(points).concat(half(points.reverse()));
    ctx.moveTo(hull[0][0],hull[0][1]);for(const p of hull)ctx.lineTo(p[0],p[1]);ctx.closePath();
  }
  if(hero)push(-20,()=>{
    if(!nodes['stage/illust'].visible)return;
    ctx.beginPath();masks.forEach(silhouette);
    ctx.strokeStyle='#ffdf8690';ctx.lineWidth=3;ctx.stroke();ctx.clip();
    if(artBg.naturalWidth){
      const fit=Math.max(1280/artBg.naturalWidth,720/artBg.naturalHeight);
      const w=artBg.naturalWidth*fit,h=artBg.naturalHeight*fit;
      ctx.drawImage(artBg,(1280-w)/2,(720-h)/2,w,h);
    }
    ctx.fillStyle='#43206455';ctx.fillRect(0,0,1280,720);
    if(paintable(art)){
      for(const k of ['b','a']){
        local(nodes['stage/illust/illust_container_'+k]);
        ctx.globalAlpha=k==='a'?1:.68;
        // Illustration skeletons put the face near the origin, even for wide poses.
        const [x,y]=art.origin,scale=1/art.units;
        const framing=k==='a'?1+3.15*clamp((t-11.3)/1.7):1;
        ctx.drawImage(art,-x*scale,framing-y*scale,art.width*scale,art.height*scale);
      }
    }
    ctx.resetTransform();ctx.globalAlpha=.13;ctx.fillStyle='#311422';
    for(let i=0;i<720;i+=4)ctx.fillRect(0,i,1280,1);
  });
  // Backfill the gaps between the irregular edges of the mountain strata.
  if(!hero)push(-11,()=>{
    const center=nodes['stage/center'];
    local(center);ctx.fillStyle='#453938';ctx.fillRect(-.99,1.27,1.98,3.5);
  });
  const shine=hero?'stage/bg/osaca/bling':'stage/center/weapon/bling';
  push(55,()=>{
    if(!nodes[shine].visible)return;
    const [x,y]=point(mul(view,nodes[shine].world));
    const age=t-(hero?14.1:5.25);
    ctx.translate(x,y);ctx.globalCompositeOperation='lighter';
    ctx.globalAlpha=.25+.65*Math.exp(-age*3);
    glow(0,0,125);
    ctx.rotate(age*1.4);ctx.fillStyle='#fffed6';
    for(let i=0;i<4;i++){
      ctx.rotate(Math.PI/2);ctx.beginPath();ctx.moveTo(-7,0);ctx.lineTo(0,65);ctx.lineTo(7,0);ctx.fill();
    }
  });
  const paper=hero&&[1,2,3].map(i=>sprite('paper'+i));
  if(hero)push(49,()=>{
    if(!nodes['fx/fanfare'].visible)return;
    const age=t-11.28;
    for(let i=0;i<94;i++){
      const u=age-i%13*.035;if(u<0)continue;
      const x=(i%2?1:-1)*(680-u*(230+i*229%290));
      const y=440-(460+i*137%430)*u+270*u*u;
      if(y>740||!paper[i%3].naturalWidth)continue;
      ctx.save();ctx.translate(640+x,y);ctx.rotate(i+u*6);
      ctx.drawImage(paper[i%3],-8,-5,16,10*Math.cos(i+u*5));ctx.restore();
    }
  });
  layers.sort((a,b)=>a.order-b.order);
  function render(seconds){
    t=seconds;
    for(const [path,k,curves] of scene.main.keys){
      const n=nodes[path];
      if(k.length===1)n[k]=curves.map(c=>sample(c,t));
      else if(k==='1_2086281974')n.on=sample(curves[0],t)>.5;
      else if(k==='20_3138646591')n.fov=sample(curves[0],t);
      else if(k==='212_304273561')n.opacity=sample(curves[0],t);
      else if(k==='212_0')n.frame=sample(curves[0],t);
    }
    for(const [path,n] of entries){
      n.visible=n.on&&n.parent.visible;
      if(!n.visible)continue;
      if(n.radius){
        const a=Math.max(0,t-8.65),r=180*(1-clamp(a/.4))**2+7.2*Math.max(0,a-.4);
        n.e=[r,r,45];
      }
      if(path==='stage/illust/cubes')n.s=Array(3).fill(clamp((t-8.65)*10));
      n.world=mul(n.parent.world,matrix(n));
    }
    const camera=nodes[hero?'[cam]/camera':'[cam]'];
    view=inverse(camera.world);focal=360/Math.tan(camera.fov*Math.PI/360);
    for(const [at,amp,duration] of shakes){
      const u=(t-at)/duration;
      if(u>=0&&u<=1){
        view[12]+=Math.sin(t*83)*amp*(1-u);
        view[13]+=Math.sin(t*109)*amp*(1-u);
      }
    }
    poseActors();
    const clock=waiting==='narration'?t:elapsed();
    for(const a of actors)a.source.poseTime=Math.max(0,clock-(a.last?.at??0));
    ctx.fillStyle=hero?'#16132b':'#ffc65d';ctx.fillRect(0,0,1280,720);
    if(nodes.stage.visible)for(const layer of layers){
      ctx.save();layer.paint();ctx.restore();
    }
    const fade=nodes['[cam]/fade'];
    if(fade?.visible&&fade.opacity>0){
      ctx.fillStyle='rgba(0,0,0,'+fade.opacity+')';ctx.fillRect(0,0,1280,720);
    }
    ctx.fillStyle='rgba(255,255,255,'+clamp(nodes['fx/bg2'].opacity+(nodes.stage.visible?0:1))+')';
    ctx.fillRect(0,0,1280,720);
  }
  function frame(){
    if(epoch!==token)return;
    const paused=waiting==='narration';
    let s=elapsed();
    for(const c of cast.querySelectorAll('canvas'))c.frozen=paused||(c===art&&s<8.15);
    if(!hero&&s>scene.main.t){
      const start=scene.main.t*.8205;
      s=start+(s-start)%(scene.main.t-start);
    }
    render(paused?NATIVE.events.result_character_epic.PauseForNarration:Math.min(scene.main.t,s));
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
