// Draw NGUI's nine-slices from MainUiS3 without reading pixels across file origins.
const skinAtlas=sheetImages.MainUiS3;
const skinImages={};
for(const name of ['ui_sign_box','ui_sign_frame']){
  const image=new Image();
  image.src=THEATRE.sprites[name];skinImages[name]=image;
}
function paintSkin(canvas){
  const width=canvas.offsetWidth,height=canvas.offsetHeight;
  if(!width||!height)return;
  const name=canvas.dataset.skin,source=skinImages[name]||skinAtlas;
  if(!source.naturalWidth)return;
  const border=name==='ui_sign_box'?23:19;
  const [x,y,w,h,left,top,right,bottom]=NATIVE.borders[name]||[0,0,source.width,source.height,border,border,border,border];
  const ctx=canvas.getContext('2d');
  canvas.width=width;canvas.height=height;
  const factor=Math.min(1,width/(left+right||1),height/(top+bottom||1));
  const dx=[0,Math.round(left*factor),width-Math.round(right*factor),width];
  const dy=[0,Math.round(top*factor),height-Math.round(bottom*factor),height];
  const sx=[x,x+left,x+w-right,x+w],sy=[y,y+top,y+h-bottom,y+h];
  for(let i=0;i<3;i++)for(let j=0;j<3;j++){
    const sw=sx[i+1]-sx[i],sh=sy[j+1]-sy[j];
    ctx.drawImage(source,sx[i]-(sw?0:1),sy[j]-(sh?0:1),sw||1,sh||1,dx[i],dy[j],dx[i+1]-dx[i],dy[j+1]-dy[j]);
  }
  if(canvas.dataset.tint){
    ctx.globalCompositeOperation='source-in';
    ctx.fillStyle=canvas.dataset.tint;ctx.fillRect(0,0,width,height);
  }
}
const skinResize=new ResizeObserver(entries=>entries.forEach(e=>paintSkin(e.target)));
function skins(root){
  const descriptors=[
    ['.summons button,.btn.cyan','btn_r6_blue_00'],['.btn.yellow','btn_r6_yellow_00'],['.btn:not(.cyan,.yellow)','btn_r6_gray_00'],
    ['.summons .amount','box_r4_00','#1172eb'],['.tabbar .active','box_r6_00','#2cadf7'],
    ['.pill','bar_r17_00','#131929e8'],['.square,.foot .currency,#skip','box_r6_00','#0c0e199e'],
    ['.foot .store','box_r6_00','#ffffff33'],['.dialog','box_r6_00','#21262d'],
    ['.resultPanel','box_r10_00','#22262d'],['.signboard','ui_sign_box','#26190fe8'],['.signRim','ui_sign_frame','#ffb62d']
  ];
  for(const [selector,name,tint] of descriptors){
    for(const target of root.querySelectorAll(selector)){
      if(target.firstElementChild?.dataset.skin)continue;
      const c=document.createElement('canvas');
      c.className='nine';c.dataset.skin=name;
      if(tint)c.dataset.tint=tint;
      target.classList.add('skinned');target.prepend(c);
      skinResize.observe(c);
    }
  }
}
function refreshSkins(){document.querySelectorAll('.nine').forEach(paintSkin)}
skinAtlas.onload=refreshSkins;
for(const im of Object.values(skinImages))im.onload=refreshSkins;
const skinWatcher=new MutationObserver(records=>{
  const roots=new Set();
  for(const {target,addedNodes,removedNodes} of records){
    for(const node of removedNodes)if(node.nodeType===1){
      if(node.classList.contains('nine'))skinResize.unobserve(node);
      node.querySelectorAll('.nine').forEach(c=>skinResize.unobserve(c));
    }
    if([...addedNodes].some(el=>el.nodeType===1&&!el.classList.contains('nine')))roots.add(target);
  }
  roots.forEach(skins);
});
skinWatcher.observe(document.getElementById('game'),{childList:true,subtree:true});
skins(document);
