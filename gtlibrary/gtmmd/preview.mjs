import {chains,demo,rad,yawPoint} from './motion.mjs';
import {solve} from './rig.mjs';
import {render} from './raster.mjs';

export const width=460,height=370,originX=46.5,originY=57,orbitSpeed=36;
export const wrapAngle=value=>(value%360+360)%360;
export const samplePose=(motion,time)=>motion.clip?.sample(time)??demo(motion.id,time/motion.duration);
export function sampleFace(motion,time){
  const pose=motion.follow?motion.clip?.sampleFace(time):null;
  const {mouthGain=1,gazeGain=1}=motion;
  if(!pose||(mouthGain===1&&gazeGain===1))return pose;
  const gaze=eye=>({...eye,
    x:Math.max(-1,Math.min(1,eye.x*gazeGain)),
    y:Math.max(-1,Math.min(1,eye.y*gazeGain))
  });
  return {...pose,mouth:Math.min(1,pose.mouth*mouthGain),eyes:{L:gaze(pose.eyes.L),R:gaze(pose.eyes.R)}};
}

export function renderActor(image,rigs,pose,angle,zoom,textures){
  const solution=solve(rigs,angle,pose);
  solution.faceTextures=textures;
  render(image,solution,originX/zoom,originY/zoom,image.width/92*zoom);
}

export function drawSource(canvas,pose){
  const context=canvas.getContext('2d');
  const project=value=>{
    const [x,y,z]=yawPoint(value,rad(33));
    return [180+x*5,134-y*5+z*1.8];
  };
  context.clearRect(0,0,canvas.width,canvas.height);
  context.strokeStyle='#303845';
  context.lineWidth=1;
  for(let i=-15;i<=15;i+=5){
    for(const [start,end] of [[[i,0,-15],[i,0,15]],[[-15,0,i],[15,0,i]]]){
      context.beginPath();context.moveTo(...project(start));context.lineTo(...project(end));context.stroke();
    }
  }
  for(const chain of chains){
    const tip=chain.at(-1);
    const color=tip.endsWith('L')?'#b2eecc':tip.endsWith('R')?'#e3adf0':'#fde5aa';
    context.strokeStyle=context.fillStyle=color;
    context.lineWidth=2;
    const path=chain.map(name=>project(pose[name]));
    context.beginPath();
    context.moveTo(...path[0]);
    for(const point of path.slice(1))context.lineTo(...point);
    context.stroke();
    for(const [x,y] of path){context.beginPath();context.arc(x,y,2.6,0,2*Math.PI);context.fill();}
  }
}
