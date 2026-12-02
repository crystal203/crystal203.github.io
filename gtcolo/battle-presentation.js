export const resultDelay=3.5;
const resultStart=1;
const victoryLoopStart=2.5;
export const deathHold=2.5;
const gravity=4;
const launchSpeed=4;
const restitution=.7;
const bounces=3;
const fallPeriod=Array.from({length:bounces+1},(_,i)=>2*launchSpeed/gravity*restitution**i);
const totalFall=fallPeriod.reduce((sum,period)=>sum+period,0);
const sides=['right','left'];
const sideFacing=facing=>facing==='back'?'right':facing==='front'?'left':facing;

export function aerialHeight(elapsed,duration){
 let time=Math.max(0,elapsed)/duration*totalFall;
 for(const period of fallPeriod){
  if(time<period)return gravity/2*time*(period-time);
  time-=period;
 }
 return 0;
}

export function battlePose(u,game,time,damaged='damaged'){
 const post=game.state==='finished'?time-game.time:0;
 if(u.hp<=0){
  if(!u.death)return {hidden:true};
  const elapsed=time-u.death.at;
  return elapsed>deathHold?{hidden:true}:{name:'dead',emotion:'damaged',facing:sideFacing(u.facing),time:elapsed};
 }
 if(post>=resultStart){
  const facing=sides[u.team];
  if(u.team!==game.winner)return {name:'seat',emotion:'tired',facing,time:post-resultStart};
  if(post>=victoryLoopStart)return {name:'victory_extra',facing,loop:true,time:post-victoryLoopStart};
  return {name:'victory_get',facing,time:post-resultStart};
 }
 const ailment=u.ailment;
 if(!ailment||time>=ailment.until){
  if(u.stunAt!=null&&time>=u.stunAt&&time<u.stunUntil)return {name:damaged,facing:u.facing,time:time-u.stunAt};
  return null;
 }
 const elapsed=time-ailment.at,facing=ailment.facing||u.facing;
 if(ailment.kind==='aerial')return {name:damaged,facing,time:elapsed,height:aerialHeight(elapsed,ailment.until-ailment.at)};
 if(ailment.kind==='down')return {name:'prostrate',fallback:damaged,facing:sideFacing(facing),time:elapsed};
 return {name:'seat',fallback:damaged,facing:sideFacing(facing),loop:true,time:elapsed};
}
