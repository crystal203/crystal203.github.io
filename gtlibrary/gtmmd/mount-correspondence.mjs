// Register attachments once in setup space. Names provide a weak family cue
// for occluded fragments. They never select the anatomical side.
const core=/^\[base\](head|face|body|arm[LR]|elbow[LR]|leg[LR])$/;
const family=n=>n.split('/').at(-1).replace(/^\[base\]/,'').replace(/^(?:[FSB]|front|side|back)_/i,'').replace(/[LRFB_\d]+$/g,'').toLowerCase();

// Artists can stage a companion on opposite sides in front and oblique art.
// Limit extrapolation of the unseen view to the observed lateral reach.
function mirrorPosition(front,side,back,cos){
  const reach=Math.max(Math.abs(front),Math.abs(side),Math.abs(back));
  const predicted=front+back+(front-back)*cos-side;
  return Math.max(-reach,Math.min(reach,predicted));
}
function describe(chart,rig,frame){
  const {w,h,rgba}=chart.tex;
  let mass=0,u=0,v=0;
  const colors=new Float32Array(64);
  for(let i=0;i<w*h;i++){
    const j=i*4,a=rgba[j+3]/255;
    if(!a)continue;
    u+=(i%w+.5)*a;v+=(Math.floor(i/w)+.5)*a;mass+=a;
    colors[(rgba[j]>>6)*16+(rgba[j+1]>>6)*4+(rgba[j+2]>>6)]+=a;
  }
  for(let i=0;i<colors.length;i++)colors[i]/=mass;
  u/=w*mass;v/=h*mass;
  const q=frame(chart,chart.p.setup);
  const x=q[0]+u*(q[2]-q[0])+v*(q[4]-q[0])-rig.joints.neck[0];
  const y=q[1]+u*(q[3]-q[1])+v*(q[5]-q[1])-rig.joints.neck[1];
  return {chart,x,y,mass,colors,family:family(chart.p.key),bone:family(chart.p.slot.bone.data.name)};
}
function cost(a,b,x,y){
  let color=0;
  for(let i=0;i<64;i++)color+=Math.abs(a.colors[i]-b.colors[i]);
  return Math.hypot((x-b.x)*.8,y-b.y)+4*color+2.5*Math.abs(Math.log(a.mass/b.mass))
    +(a.family===b.family?0:3)+(a.bone===b.bone?0:1);
}
// Minimum-cost, one-to-one assignment with a private unmatched option per row.
function assign(scores,limit){
  const n=scores.length;if(!n)return [];
  const real=scores[0].length,m=real+n;
  const u=new Float64Array(n+1),v=new Float64Array(m+1);
  const row=new Int32Array(m+1),prev=new Int32Array(m+1);
  for(let i=1;i<=n;i++){
    row[0]=i;let j=0;
    const used=new Uint8Array(m+1),min=new Float64Array(m+1).fill(Infinity);
    do{
      used[j]=1;const r=row[j];let delta=Infinity,k=0;
      for(let t=1;t<=m;t++)if(!used[t]){
        const c=(t<=real?scores[r-1][t-1]:limit)-u[r]-v[t];
        if(c<min[t]){min[t]=c;prev[t]=j;}
        if(min[t]<delta){delta=min[t];k=t;}
      }
      for(let t=0;t<=m;t++)if(used[t]){u[row[t]]+=delta;v[t]-=delta;}else min[t]-=delta;
      j=k;
    }while(row[j]);
    do{const k=prev[j];row[j]=row[k];j=k;}while(j);
  }
  const out=Array(n).fill(-1);
  for(let j=1;j<=real;j++)if(row[j]&&scores[row[j]-1][j-1]<limit)out[row[j]-1]=j-1;
  return out;
}
export function registerAccessories(maps,rigs,frame,sideAngle){
  const cos=Math.cos(sideAngle*Math.PI/180);
  // Independent props often have one root branch and a different set of
  // painted children in each view. Move the entire mirrored assembly using
  // the fitted root pivot, including sprites that are only visible in side.
  const branches=rigs.map(r=>{
    const groups=new Map();
    for(const b of r.skeleton.bones){
      if(!b.parent||b.parent.parent||r.drivers.has(b))continue;
      const key=family(b.data.name);
      groups.set(key,groups.has(key)?null:r.binds[b.data.index].x-r.joints.neck[0]);
    }
    return groups;
  });
  function assemblyShift(chart){
    if(chart.p.driver)return null;
    let b=chart.p.slot.bone;
    while(b.parent?.parent)b=b.parent;
    const xs=branches.map(group=>group.get(family(b.data.name)));
    if(!xs.every(Number.isFinite))return null;
    const [front,side,back,mirror]=xs;
    return mirrorPosition(front,side,back,cos)-mirror;
  }
  for(const mounts of [true,false]){
    const groups=maps.map((map,i)=>{
      const pieces=[];
      for(const [key,c] of map){
        if(core.test(key)||key.startsWith('head-mount-')!==mounts)continue;
        pieces.push(describe(c,rigs[i],frame));map.delete(key);
      }
      return pieces;
    });
    const tracks=groups[0].map(f=>[f]);
    for(const i of [2,1]){
      const found=groups[i],used=new Set();
      const scores=tracks.map(t=>found.map(d=>{
        const source=t[0]||t[2],x=t[0]?.x??-t[2].x;
        const rear=t[2]?.x??-x;
        const predicted=i===2?-x:((x+rear)+(x-rear)*cos)/2;
        return !mounts&&source.family!==d.family?1e6:cost(source,d,predicted,source.y);
      }));
      assign(scores,19).forEach((j,k)=>{if(j>=0){tracks[k][i]=found[j];used.add(j);}});
      found.forEach((d,j)=>{if(!used.has(j)){const t=[];t[i]=d;tracks.push(t);}});
    }
    // Reflect paired anatomy, but keep a unique horn, bag, or companion on
    // its own track. Mirroring its artwork alone reverses its physical side.
    const ref=t=>t[0]||t[2]||t[1];
    const coords=t=>t[0]?.x??(t[2]?-t[2].x:t[1].x);
    const peers=tracks.map((t,i)=>{
      let best=i,min=13;
      const x=coords(t),a=ref(t);
      tracks.forEach((s,j)=>{
        const other=coords(s),b=ref(s);
        if(!mounts&&a.family!==b.family)return;
        if(x*other>=0||Math.min(Math.abs(x),Math.abs(other))<1)return;
        const score=cost(a,{...b,x:other},-x,a.y);
        if(score<min){min=score;best=j;}
      });
      return best;
    });
    // The positive and reflected rig share exact slot indices and atlas
    // pixels. Match components in reflected slot space before assigning IDs.
    const mirrors=groups[3];
    const reflected=assign(groups[1].map(s=>mirrors.map(m=>s.chart.p.slot.data.index===m.chart.p.slot.data.index?
      cost(s,m,-s.x,s.y):1e6)),30);
    for(let i=0;i<tracks.length;i++){
      const t=tracks[i];if(!t[1])continue;
      const m=mirrors[reflected[groups[1].indexOf(t[1])]];
      if(m)tracks[peers[peers[i]]===i?peers[i]:i][3]=m;
    }
    tracks.forEach((t,i)=>{
      const key=(mounts?'head-mount-':'accessory-')+i;
      t.forEach((d,k)=>maps[k].set(key,d.chart));
      const shift=t[3]&&assemblyShift(t[3].chart);
      if(shift!=null)t[3].chart.mirrorShift=shift;
      else if(t[0]&&t[3]&&(mounts||(t[2]&&t[0].x*t[2].x<0&&Math.abs(t[0].x)>3))){
        const f=t[0].x,b=t[2]?.x??-f;
        const expected=(f+b)/2+(f-b)/2*cos;
        const x=t[1]?mirrorPosition(f,t[1].x,b,cos):expected;
        t[3].chart.mirrorShift=x-t[3].x;
      }
    });
  }
}
