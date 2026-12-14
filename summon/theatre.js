// Column-major matrices. Unity cameras face local +Z, with ZXY Euler rotations.
function createTheatre(canvas) {
  const gl = canvas.getContext("webgl", {alpha:true,antialias:true,preserveDrawingBuffer:true});
  if (!gl) return null;
  const {tracks}=THEATRE;
  const nodes={...THEATRE.nodes},models={...THEATRE.models,...RENEW.models};
  const textures={...THEATRE.textures,...RENEW.images};
  for(const [path,n] of Object.entries(RENEW.nodes)){
    if(!path||path==='bg'||/^(Object|wing_)/.test(path))nodes[path?'renew/'+path:'renew']=n;
  }
  const program=gl.createProgram();
  function shader(type,src) {
    const s=gl.createShader(type);
    gl.shaderSource(s,src);gl.compileShader(s);
    if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));
    gl.attachShader(program,s);
  }
  shader(gl.VERTEX_SHADER,`
    attribute vec3 pos, nor, skin;
    attribute vec2 uv;
    uniform mat4 bones[14], view;
    varying vec2 fUV, fCap;
    varying float light;
    void main(){
      mat4 m=view*(bones[int(skin.x)]*skin.z + bones[int(skin.y)]*(1.-skin.z));
      vec4 p=m*vec4(pos,1.);
      vec3 n=normalize(mat3(m)*nor);
      fUV=uv;fCap=n.xy*.48+.5;
      light=.91+.13*dot(n,normalize(vec3(-.4,.85,-.5)));
      gl_Position=vec4(p.x*2.09928,p.y*3.73205,p.z*1.001-.02,p.z);
    }`);
  shader(gl.FRAGMENT_SHADER,`
    precision mediump float;
    uniform sampler2D diffuse,cap;
    uniform float shine, brightness, glass;
    uniform vec4 emission;
    varying vec2 fUV, fCap;
    varying float light;
    void main(){
      vec4 c=texture2D(diffuse,fUV);
      if(glass>0.){
        if(glass<1.5){
          vec3 reflection=texture2D(diffuse,fCap).rgb;
          float edge=smoothstep(.18,.44,length(fCap-.5));
          vec3 tint=mix(vec3(.16,.69,.86),vec3(.91,1.,1.),edge);
          gl_FragColor=vec4(tint*(.44+reflection),.22+.43*edge);
        }else{
          gl_FragColor=c*vec4(.41,1.,.97,glass>2.5?.72:.48);
        }
        return;
      }
      if(emission.a>0.){
        gl_FragColor=c*emission;
        return;
      }
      if(c.a<.06)discard;
      vec3 lut=texture2D(cap,fCap).rgb;
      gl_FragColor=vec4((c.rgb*light*(.9+.24*lut)+shine*lut*.085)*brightness,c.a);
    }`);
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const u=k=>gl.getUniformLocation(program,k), uv=u('view'), ub=u('bones[0]'), us=u('shine'), ue=u('emission'), ug=u('glass'), ul=u('brightness');
  gl.uniform1f(ul,1);
  gl.uniform1i(u('diffuse'),0);gl.uniform1i(u('cap'),1);
  const attrs=['pos','nor','uv','skin'].map(k=>gl.getAttribLocation(program,k));
  attrs.forEach(x=>gl.enableVertexAttribArray(x));
  gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);
  gl.enable(gl.BLEND);gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,1);
  const tex={}, buffers={};
  const ready=Promise.all(Object.entries(textures).map(async ([k,src])=>{
    const img=new Image();img.src=src;await img.decode();
    const t=gl.TEXTURE_2D;tex[k]=gl.createTexture();gl.bindTexture(t,tex[k]);
    gl.texImage2D(t,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,img);
    gl.texParameteri(t,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    if(!(img.width&(img.width-1)) && !(img.height&(img.height-1))){
      gl.generateMipmap(t);gl.texParameteri(t,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
    }else for(const a of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(t,a,gl.CLAMP_TO_EDGE);
  }));
  function buffer(t,s) {
    const bytes=Uint8Array.from(atob(s),x=>x.charCodeAt(0)),buf=gl.createBuffer();
    gl.bindBuffer(t,buf);gl.bufferData(t,bytes,gl.STATIC_DRAW);
    return {buf,n:bytes.length/2};
  }
  for(const [id,m] of Object.entries(models))buffers[id]=[buffer(gl.ARRAY_BUFFER,m.v),buffer(gl.ELEMENT_ARRAY_BUFFER,m.i)];
  const {mul,matrix,I,inverse,sample}=sceneMath;
  function apply(changes,id,time){
    const clip=tracks[id];time=Math.min(time,clip.t);
    for(const [path,k,curves] of clip.keys)(changes[path]??={})[k]=curves.map(c=>sample(c,time));
  }
  const trees={};
  for(const [k,node] of Object.entries(nodes)){
    const [base,...rest]=k.split('/'),path=rest.join('/');
    (trees[base]??=[]).push([path,rest.slice(0,-1).join('/'),rest.at(-1),node]);
  }
  const sk=new Float32Array(16*14);
  function render(tree,parent,changes,prefix='',spin=0,visible=()=>true){
    const m={},byName={};
    for(const [path,up,key,n] of trees[tree]){
      let local=matrix({...n,...changes[prefix+path]});
      if(path==='root/mileage_stone'&&tree==='packc')local[14]+=.049;
      if(path.endsWith('mileage_stone/mesh'))local=mul(local,matrix({p:[0,0,0],e:[0,spin*.085,0],s:[1,1,1]}));
      if(key?.endsWith('_fly'))local=mul(local,matrix({p:[0,0,0],e:[0,0,spin],s:[1,1,1]}));
      byName[key]=m[path]=mul(path?m[up]:parent,local);
    }
    if(tree==='scene')gl.uniformMatrix4fv(uv,false,inverse(m['camera/arm1/[cam]']));
    for(const [path,,,n] of trees[tree]){
      if(!n.mesh||!visible(path))continue;
      if(tree==='renew')gl.uniform1f(ug,n.tex==='matcap_glass'?1:n.tex==='wing_sub'?2:3);
      const light=path.includes('/fx_open');
      if(light){
        const color=changes[path.replace('/line1','')];
        if(!(color?.a?.[0]>.0001))continue;
        gl.uniform4f(ue,color.r[0],color.g[0],color.b[0],color.a[0]);
        gl.depthMask(false);
        gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
      }
      if(n.bones)n.bones.forEach((name,i)=>sk.set(mul(byName[name],models[n.mesh].bind[i]),16*i));
      else sk.set(m[path]);
      gl.uniformMatrix4fv(ub,false,sk);
      gl.uniform1f(us,n.cap==='matcap_room'?0:1);
      gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,tex[n.tex]);
      gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,tex[n.cap]||tex.matcap_room);
      const [v,i]=buffers[n.mesh];
      gl.bindBuffer(gl.ARRAY_BUFFER,v.buf);gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,i.buf);
      attrs.forEach((a,j)=>gl.vertexAttribPointer(a,j===2?2:3,gl.FLOAT,false,44,[0,12,24,32][j]));
      gl.drawElements(gl.TRIANGLES,i.n,gl.UNSIGNED_SHORT,0);
      if(light){
        gl.depthMask(true);
        gl.uniform4f(ue,0,0,0,0);
        gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
      }
    }
    return m;
  }
  function project(cam,world,x,y,z){
    const m=mul(inverse(cam),world);
    const depth=m[2]*x+m[6]*y+m[10]*z+m[14],scale=1343.54/depth;
    return [640+(m[0]*x+m[4]*y+m[8]*z+m[12])*scale,360-(m[1]*x+m[5]*y+m[9]*z+m[13])*scale,scale];
  }
  // Project a local rectangle into CSS homogeneous coordinates with the same
  // perspective as the mesh. Corners are the package_c MASK and root/mask bounds.
  function panel(cam,world,x,y,z,dx,dy){
    const v=mul(inverse(cam),world);
    const origin=[0,1,2].map(i=>v[i]*x+v[4+i]*y+v[8+i]*z+v[12+i]);
    const f=1343.54;
    function column(x,y,z){
      return [(f*x+640*z)/origin[2],(360*z-f*y)/origin[2],0,z/origin[2]];
    }
    return 'matrix3d('+[
      ...column(v[0]*dx,v[1]*dx,v[2]*dx),
      ...column(v[4]*dy,v[5]*dy,v[6]*dy),0,0,1,0,
      ...column(...origin)
    ].join(',')+')';
  }
  // c_1 ... c_10 are the ten package sockets on the animated box.
  function frame({part,time,items,index=0,noSign=false,outer}){
    const changes={},suffix=noSign?'_nosign':'';
    apply(changes,'1'+suffix,part==='door'?time:4);
    if(part==='sign') apply(changes,'drone_idle',time%tracks.drone_idle.t);
    const lifted=part==='pack'||part==='withdraw';
    if(!['door','sign'].includes(part))apply(changes,'2'+suffix,part==='drop'?time:2);
    if(part==='change'){
      apply(changes,'box_change',time);
      shakeOuterBox(changes,time,sample);
    }
    if(lifted||part==='open'||part==='end')apply(changes,'box_open',part==='open'?time:1);
    if(part==='end')apply(changes,'end',time);
    gl.viewport(0,0,canvas.width,canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    const m=render('scene',I,changes,'',time*2400,path=>{
      if(path.startsWith('room/'))return part==='door'&&time<3.167;
      if(path.startsWith('actor/drone/'))return ['door','sign'].includes(part)||(part==='drop'&&time<1.45);
      return true;
    });
    const best=Math.max(...items.map(x=>x.tier));
    const box=outer?(part==='door'||part==='sign'||part==='drop'||(part==='change'&&time<NATIVE.events.gatcha_main_box_change.BoxChange)?outer.before:outer.after):best;
    if(part==='change')gl.uniform1f(ul,1+(sample(RENEW.cues.brightness,time)-.5)*.26);
    render('box'+('abc'[box]),m['actor/box/outer'],changes,'actor/box/outer/box/');
    if(part==='change'){
      gl.uniform1f(ul,1);
      const fx=renewState(time,sample);
      if(fx){
        gl.depthMask(false);
        const fxWorld=render('renew',m['actor/box/dummy'],fx.transforms,'',0,path=>fx.active.has(path));
        gl.uniform1f(ug,0);gl.depthMask(true);
        fx.origin=project(m['camera/arm1/[cam]'],fxWorld[''],0,0,0);
      }
      return fx;
    }
    if(!lifted&&part!=='open')return;
    let screen;
    for(let i=index;i<items.length;i++){
      const item=items[i],{weapon,converted,tier}=item;
      const pack=item.pack||(weapon?'w_'+('abc'[tier]):'abc'[tier]),state={};
      let anchor=m['actor/box/content/c_'+(i+1)];
      const active=lifted&&i===index;
      if(active){
        const clip=packageMotion(item);
        apply(state,clip,part==='withdraw'?tracks[clip].t:time);
        if(part==='pack'&&time>=tracks[clip].t){
          const idle=tier!==2?'content_idle':weapon?'content_w_idle_legendary':'content_c_idle_epic';
          apply(state,idle,(time-tracks[clip].t)%tracks[idle].t);
        }
        if(part==='withdraw'){
          const base=state[''].p;
          const close={};apply(close,'content_end',time);
          // Keep the open white box anchored to its own last pose.
          state[''].p=close[''].p.map((x,j)=>x+base[j]-tracks.content_end.keys[0][2][j][0][4]);
          if(tier<2)state[''].e=close[''].e;
        }
        const timing=NATIVE.timings['package_'+pack];
        const duplicate=converted&&tier===2;
        const delay=duplicate?timing.offsetAnimationOverlapDelay:timing.offsetAnimationDelay;
        const duration=duplicate?timing.offsetAnimationOverlapDuration:timing.offsetAnimationDuration;
        const u=part==='withdraw'?1:Math.max(0,Math.min(1,(time*60-delay)/duration));
        const blend=u*u*(3-2*u);
        for(let j=12;j<=14;j++)anchor[j]+=(m['actor/box/content'][j]-anchor[j])*blend;
      }
      const stone=active&&converted&&(part==='withdraw'||time>=(tier===2?.283:.617));
      const pm=render('pack'+pack,anchor,state,'',time*2100,p=>{if(p==='root/window'&&tier===2)return false;return !p.includes('mileage_stone')||stone});
      if(active){
        const cam=m['camera/arm1/[cam]'];
        const center=project(cam,pm.root,weapon?0:tier===2?0:.011,weapon?0:tier===2?0:.022,.01);
        const above=project(cam,pm.root,0,.09,.01),zero=project(cam,pm.root,0,0,.01);
        screen={x:center[0],y:center[1],scale:center[2]/1320,angle:Math.atan2(above[0]-zero[0],zero[1]-above[1])};
        if(tier===2&&!weapon){
          const cover=pm['root/[bone]com_cover/[bone]cover_rotate/background'];
          screen.cover=panel(cam,cover,-.1006,.13747,.001,.0005,-.0005);
          screen.window=panel(cam,pm.root,.08637,.12464,.05197,-.0005,-.0005);
        }
      }
    }
    return screen;
  }
  return {ready,frame};
}
function packageMotion(item){
  if(item.weapon)return item.tier===2?'content_w_start_legendary':'content_start';
  return (item.tier===2?'content_c_start_epic':'content_start')+(item.converted?'_mileage':'');
}

const sceneMath=(()=>{
  function mul(a,b) {
    const m=new Float32Array(16);
    for(let i=0;i<16;i+=4)for(let j=0;j<4;j++)m[i+j]=a[j]*b[i]+a[j+4]*b[i+1]+a[j+8]*b[i+2]+a[j+12]*b[i+3];
    return m;
  }
  function rot([a,b,c]){
    const d=Math.PI/360,x=Math.sin(a*d),y=Math.sin(b*d),z=Math.sin(c*d),i=Math.cos(a*d),j=Math.cos(b*d),k=Math.cos(c*d);
    return [x*j*k+i*y*z,i*y*k-x*j*z,i*j*z-x*y*k,i*j*k+x*y*z];
  }
  function matrix({p,q,e,s}){
    const [x,y,z,w]=e?rot(e):q,[a,b,c]=s;
    return [(1-2*y*y-2*z*z)*a,2*(x*y+w*z)*a,2*(x*z-w*y)*a,0,
      2*(x*y-w*z)*b,(1-2*x*x-2*z*z)*b,2*(y*z+w*x)*b,0,
      2*(x*z+w*y)*c,2*(y*z-w*x)*c,(1-2*x*x-2*y*y)*c,0,...p,1];
  }
  const I=matrix({p:[0,0,0],e:[0,0,0],s:[1,1,1]});
  function inverse(m){
    const a=[m[0],m[4],m[8],0,m[1],m[5],m[9],0,m[2],m[6],m[10],0,0,0,0,1];
    for(let i=0;i<3;i++)a[12+i]=-m[i*4]*m[12]-m[i*4+1]*m[13]-m[i*4+2]*m[14];
    return a;
  }
  function sample(c,t){
    let i=c.length-1;
    while(i>0&&c[i][0]>t)i--;
    const [start,a,b,d,v]=c[i],x=Math.max(0,t-start);
    return ((a*x+b)*x+d)*x+v;
  }
  return {mul,matrix,I,inverse,sample};
})();
