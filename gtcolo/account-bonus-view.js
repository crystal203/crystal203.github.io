import {normalizeAccountBonuses} from './account-bonuses.js';

const stats={attack:'攻击',defense:'防御',hp:'生命',skill:'技能伤害'};
const sections=[
 ['图鉴',group=>group.id==='ItemCollection'||group.id==='HeroCollection'],
 ['道具图鉴条件加成',group=>group.section==='ItemCollection'&&group.id!==group.section],
 ['守护者等级',group=>group.section==='GuardianLevel'],
 ['守护者精通',group=>group.section==='GuardianMastery'],
];

export function openAccountBonuses(dialog,{groups,settings,team,apply}){
 const form=dialog.querySelector('form'),select=form.querySelector('#account-team'),content=form.querySelector('#account-fields');
 const draft=structuredClone(settings);
 select.value=team;
 function render(){
  const active=draft[Number(select.value)];
  content.replaceChildren();
  for(const [title,include] of sections){
   const rows=groups.filter(include);
   const section=document.createElement(title==='道具图鉴条件加成'?'details':'section');
   const heading=document.createElement(section.tagName==='DETAILS'?'summary':'h3');
   heading.textContent=title;
   section.append(heading);
   const table=document.createElement('table'),header=table.createTHead().insertRow(),body=table.createTBody();
   const mastery=title==='守护者精通';
   for(const text of ['来源',...Object.values(stats).map(name=>name+(mastery?'等级':' %'))]){
    const cell=document.createElement('th');
    cell.scope='col';cell.textContent=text;header.append(cell);
   }
   for(const group of rows){
    const row=body.insertRow(),label=document.createElement('th');
    label.scope='row';
    label.textContent=group.label;
    row.append(label);
    for(const [stat,name] of Object.entries(stats)){
     const cell=row.insertCell(),defaultValue=group.values[stat];
     if(defaultValue==null){cell.textContent='—';continue;}
     const input=document.createElement('input');
     const skill=group.levels?.[stat];
     input.type='number';input.min='0';input.step=skill?'1':'any';input.required=true;
     if(skill)input.max=String(skill.curve.length-1);
     input.setAttribute('aria-label',group.label+' '+name+(skill?'等级':' %'));
     input.dataset.bonus=group.id;input.dataset.stat=stat;
     const value=active[group.id]?.[stat];
     input.value=skill?String(value??skill.defaultLevel):String(Number(((value??defaultValue)*100).toFixed(8)));
     const bonus=skill?document.createElement('small'):null;
     const updateBonus=()=>{if(bonus)bonus.textContent=(100*skill.curve[input.valueAsNumber]).toLocaleString('zh-CN',{maximumFractionDigits:2})+'%';};
     input.addEventListener('input',()=>{
      if(input.validity.valid){
       (active[group.id]??={})[stat]=skill?input.valueAsNumber:input.valueAsNumber/100;
       updateBonus();
      }
     });
     cell.append(input);
     if(bonus){updateBonus();cell.append(bonus);}
    }
   }
   section.append(table);
   content.append(section);
  }
 }
 select.onchange=render;
 form.querySelector('#account-defaults').onclick=()=>{draft[Number(select.value)]={};render();};
 form.querySelector('#account-cancel').onclick=()=>dialog.close();
 form.onsubmit=event=>{
  event.preventDefault();
  apply(normalizeAccountBonuses(draft,groups));
  dialog.close();
 };
 render();
 dialog.showModal();
}
