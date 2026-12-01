// ManualSunyeoBattleAction.lua defines all four muzzle offsets. The exported
// normal-action plan contains the lateral entries and needs the vertical pair.
export const dabinAimOffsets={
 left:{shoot:[0,0,.6],fire:[0,0,.3]},right:{shoot:[0,0,-.6],fire:[0,0,-.3]},
 up:{shoot:[0,0,-.7],fire:[0,0,-.4]},down:{shoot:[0,0,-.2],fire:[0,0,-.2]},
};

export function completeCombatPlans(key,native){
 if(key==='villainredhood'){
  const name='ManualGrenadeLauncher:VillainRedhood';
  return {...native,actions:{...native.actions,[name]:{...native.actions[name],ActionDuration:.25}}};
 }
 if(key!=='sunyeo')return native;
 const plans=native.plans.map(plan=>plan.action==='ManualSunyeo'?{
  ...plan,aimOffsets:{...dabinAimOffsets,...plan.aimOffsets},
 }:plan);
 return {...native,plans};
}
