// The nested princess_effect runs on the box-change clock, starting at frame 53.
const renewalStart=RENEW.cues.fx2.find(k=>k[4]===1)[0];
const unit=x=>Math.min(1,Math.max(0,x));
function shakeOuterBox(changes,t,sample){
  const p=changes['actor/box'].p;
  for(const [key,amp,duration] of [['shaker1',.007,.7],['shaker2',.15,.3]]){
    const u=(t-RENEW.cues[key].at(-1)[0])/duration;
    if(u>=0&&u<1){
      p[0]+=amp*Math.sin(t*98)*(1-u);
      p[1]+=amp*Math.cos(t*125)*(1-u);
    }
  }
}
const wingTracks=Object.entries(RENEW.nodes).filter(([path])=>/^(Object|wing_|bg)/.test(path));
function renewState(time,sample){
  if(!sample(RENEW.cues.fx2,time))return null;
  const t=time-renewalStart,transforms={},active=new Set();
  for(const [path,n] of wingTracks){
    const parent=path.slice(0,path.lastIndexOf('/'));
    if(path.includes('/')&&!active.has(parent))continue;
    if(!(n.active?sample(n.active,t):n.on))continue;
    const local=transforms[path]={};
    for(const [k,tracks] of Object.entries(n.tracks||{}))local[k]=tracks.map(c=>sample(c,t));
    if(n.grow){
      const [from,to,duration]=n.grow;
      const u=unit((t-n.active.find(k=>k[4]===1)[0])/duration);
      const s=unit(to+(from-to)*(1-u)**2);
      local.s=n.s.map(x=>x*s);
    }
    active.add(path);
  }
  return {transforms,active};
}
function prepareRenewal(){
  overlay.innerHTML='<canvas id="renewLight" class="full" width="1280" height="720"></canvas><canvas id="renewSeal" width="1600" height="800"></canvas>';
  const seal=$('#renewSeal'),ctx=$('#renewLight').getContext('2d');
  const {sample}=sceneMath;
  const glitch=new Image();glitch.src=RENEW.images.glitch;
  const spineKey='Spine GameObject (ui_transition_lobby_short)';
  const sealNode=RENEW.nodes[spineKey];
  const sealAt=sealNode.active.find(k=>k[4]===1)[0];
  seal.poseTime=0;
  animateArt(seal,88999,false,'transition_to_lobby');
  function halo(x,y,r,opacity,color){
    if(opacity<=0)return;
    const g=ctx.createRadialGradient(x,y,0,x,y,r);
    g.addColorStop(0,'white');g.addColorStop(.34,color);g.addColorStop(1,color+'00');
    ctx.globalAlpha=unit(opacity);ctx.fillStyle=g;ctx.fillRect(x-r,y-r,r*2,r*2);
  }
  return (clock,fx)=>{
    const t=clock-renewalStart,cut=NATIVE.events.gatcha_main_box_change.BoxChange;
    const [x,y]=fx?.origin||[640,360];
    const bg=RENEW.cues.bg.map(c=>Math.round(sample(c,clock)*255));
    const dark=unit((clock-.32)/.56)*unit((2.42-clock)/.24);
    cinema.style.backgroundColor='rgb('+bg.join(',')+')';
    cinema.style.setProperty('--dark',dark);
    ctx.clearRect(0,0,1280,720);ctx.save();
    ctx.globalCompositeOperation='lighter';
    if(sample(RENEW.cues.fx1,clock)){
      const fill=unit((clock-.3167)/.8)*unit((2.64-clock)/.45);
      for(let i=0;i<86;i++){
        const k=(i*.3177+clock*.79)%1,ang=i*2.4+clock*.46+i*i*.24,r=45+Math.pow(k,1.45)*630;
        const a=x+r*Math.cos(ang),b=y+r*Math.sin(ang)*.78;
        ctx.globalAlpha=Math.sin(k*Math.PI)*fill;ctx.fillStyle=i%2?'#6efff7':'#fff';
        ctx.beginPath();ctx.arc(a,b,1+i%4*.63,0,Math.PI*2);ctx.fill();
      }
      halo(x,y,510,fill*.23,'#59fff5');
    }
    if(fx){
      const impact=unit((t-.42)*16)*unit((.81-t)*3);
      halo(x,y,460,impact*.65,'#5dfbff');
      for(let i=0;i<38;i++){
        const a=i*2.4,r=90+(t-.42)*(490+79*(i%5));
        ctx.globalAlpha=impact;ctx.lineWidth=1+i%3;ctx.strokeStyle='#cafffb';
        ctx.beginPath();ctx.moveTo(x+r*Math.cos(a),y+r*Math.sin(a));ctx.lineTo(x+r*1.27*Math.cos(a),y+r*1.27*Math.sin(a));ctx.stroke();
      }
      if(t>=1&&glitch.naturalWidth){
        for(let j=1;j<=5;j++){
          const node=RENEW.nodes['end/glitch'+j];
          if(sample(node.active,t)){
            ctx.globalAlpha=.53;
            ctx.drawImage(glitch,x+node.p[0]*100-405,y-node.p[1]*72-55,810,110);
          }
        }
      }
    }
    const burst=clock-RENEW.cues.fx3.find(k=>k[4]===1)[0];
    if(burst>=0&&burst<.7){
      const k=unit(burst/.52);
      halo(x,y,380+k*720,Math.sin(Math.PI*unit(burst/.38)),'#92fff6');
      ctx.strokeStyle='#e6ffff';ctx.globalAlpha=(1-k)**2;ctx.lineWidth=24*(1-k)+1;
      ctx.beginPath();ctx.arc(x,y,140+680*k,0,Math.PI*2);ctx.stroke();
    }
    ctx.restore();
    const white=unit((clock-(cut-.13))/.09)*unit((cut+.16-clock)/.12);
    if(white){ctx.fillStyle='rgba(255,255,255,'+white+')';ctx.fillRect(0,0,1280,720)}
    const last=t>=1&&t<=1.23;
    seal.poseTime=Math.max(0,t-(last?1:sealAt));
    const w=last?2800:1340;
    seal.style.transform='translate('+x+'px,'+y+'px) translate(-50%,-50%) scale('+w/1600+')';
    seal.style.opacity=(last||sample(sealNode.active,Math.max(t,0)))?1-white:0;
  };
}
