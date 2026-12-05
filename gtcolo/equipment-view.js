import {copyTeamRelic,gearRows,magnitude,normalizeEquipment,recommendedEquipment,supportsShield,teamRelicOptions} from './equipment.js';

const slots=[['accessory','饰品'],['card1','魔卡 1'],['card2','魔卡 2'],['merch','周边'],['relic','遗物']];
const cardIndex={card1:0,card2:1};
const group=slot=>slot in cardIndex?'cards':slot;
const getId=(loadout,slot)=>slot in cardIndex?loadout.cards[cardIndex[slot]]:loadout[slot];
const element=(tag,text='',cls='')=>Object.assign(document.createElement(tag),{textContent:text,className:cls});
const button=(text,callback,cls='')=>Object.assign(element('button',text,cls),{type:'button',onclick:callback});
const percentFormatter=new Intl.NumberFormat('zh-CN',{maximumFractionDigits:1,style:'percent'});
const pct=value=>percentFormatter.format(value);
const statsFields={TotalAttackScale:['攻击','AttackScale'],DefenseScale:['防御','DefenseScale'],HpScale:['生命','HpScale'],
 RecoveryScale:['恢复能力','RecoveryScale'],SuperSkillScale:['技能伤害','AttackScale'],ManaRegenScale:['武器技能恢复速度','Scale'],
 CriticalChanceUp:['暴击率','CriticalUp',.01],CriticalResistanceUp:['暴击抗性','CriticalResistance',.01],
 CriticalMultiplierScaleUp:['暴击伤害','CriticalUp'],ShieldGenerationOnBattleStart:['开战护盾','Generation'],
 WeaponDefenseUp:['装备防御','DefUp'],TargetConditionDamageBoost:['PvP 伤害','PvpModifier'],
 HpRecoveryOnKill:['击败敌人时恢复生命','Recovery'],ShieldGenerationOnKill:['击败敌人时获得护盾','Generation']};
const elements={fire:'火',ice:'水',earth:'土',light:'光',darkness:'暗',none:'虚'};

function optionText(row,catalog) {
 const level=row.Level, spec=catalog.optionSpecs[row.OptionId];
 const label=catalog.optionNames[row.OptionId];
 const field=statsFields[spec.Class];
 if(field)return `${field[0]} +${pct(magnitude(spec,field[1],level)*(field[2]??1))}`;
 if(spec.Class==='ElementalScale')return `${elements[spec.Elemental]}属性攻击 +${pct(magnitude(spec,'ElementalScale',level))}`;
 if(spec.Class==='DebuffResist'){
  const chance=pct(magnitude(spec,'Resist',level));
  if(spec.ResistType==='Defense')return `抵抗防御或属性抗性降低 ${chance}`;
  return label.replace(/\{0\}[％%]?/,chance).split('\n')[0];
 }
 if(spec.Class==='WeaponDamageReduction')return `${label} +${magnitude(spec,'DamageReduction',level)}`;
 if(spec.Class==='ManaRecoveryOnKill')return `${label} ${magnitude(spec,'Recovery',level)/catalog.manaPerSecond} 秒`;
 if(spec.Class==='MerchOnHit')return `${label} ${pct(magnitude(spec,'DpsMultiplier',level))} 每 ${spec.CoolTime} 秒`;
 if(spec.ScriptName==='OnHitHealMerch')return `${label} ${pct(magnitude(spec,'RecoveryMultiplier',level))} 每 ${spec.CoolTime} 秒`;
 if(spec.ScriptName==='ProtectionBaseSuperMerch')return `减免技能伤害加成的 ${pct(magnitude(spec,'ReductionModifier',level))}，上限 ${pct(spec.ProtectionCap)}`;
 if(spec.Class==='MerchDamageBoost') {
  const condition=spec.OptionType==='CoopClass'?'对坦克':spec.HighHpRatio?`对生命 ≥${pct(spec.HighHpRatio)} 的目标`:`对生命 ≤${pct(spec.LowHpRatio)} 的目标`;
  return `${condition}伤害 +${pct(magnitude(spec,'DamageModifier',level))}`;
 }
 if(spec.Class==='MerchConditionShield')return `生命 ≤${pct(spec.TargetHpRate)} 时获得 ${pct(magnitude(spec,'ShieldGenerationRate',level))} 临时护盾`;
 if(spec.Class==='BuffOnKill') {
  const buff=catalog.buffSpecs[spec.BuffId];
  return `${label} ${pct(magnitude(buff,'AttackScale',level))}，持续 ${buff.Duration} 秒`;
 }
 if(spec.Class==='Exorcism')return `${label} +${magnitude(spec,'Exorcism',level)}`;
 return label;
}

function relicSetText(row,catalog) {
 const buff=catalog.buffSpecs[catalog.optionSpecs[row.OptionId].BuffId];
 const field=buff.ClassName==='Critical'?['暴击率','Critical',.01]:statsFields[buff.ClassName];
 return `${field[0]} +${pct(magnitude(buff,field[1],row.Level)*(field[2]??1))}`;
}

let itemAtlas;
async function itemIcon(canvas,icon) {
 itemAtlas??=Promise.all([
  GTResources.fetch('/gtlibrary/gtatlas/assets/items.json').then(response=>{
   if(!response.ok)throw Error('物品图集索引读取失败：HTTP '+response.status);
   if(response.headers.get('content-type')?.includes('text/html'))throw Error('物品图集索引返回了 HTML');
   return response.json();
  }),
  GTResources.image('/gtlibrary/gtatlas/assets/items.png')
 ]).catch(error=>{itemAtlas=null;throw error;});
 const [data,image]=await itemAtlas;
 const frame=data.frames[icon]?.frame;
 if(!frame||!canvas.isConnected)return;
 const scale=Math.min(canvas.width/frame.w,canvas.height/frame.h),w=frame.w*scale,h=frame.h*scale;
 const ctx=canvas.getContext('2d');
 ctx.imageSmoothingEnabled=false;
 ctx.drawImage(image,frame.x,frame.y,frame.w,frame.h,(canvas.width-w)/2,(canvas.height-h)/2,w,h);
}

export function openEquipment(dialog,{catalog,placements,units,selected,onPreview,onApply}) {
 const drafts=placements.map((p,i)=>normalizeEquipment(p.equipment,catalog,units[i].hero));
 const host=dialog.querySelector('.gear-body'),heroList=element('div','','gear-members'),slotList=element('div','','gear-slots');
 const search=Object.assign(element('input','','gear-search'),{type:'search',placeholder:'搜索名称或属性'});
 search.setAttribute('aria-label','搜索装备');
 const choices=element('div','','gear-choices'),description=element('section','','gear-description');
 const pane=element('div','','gear-pane'),summary=element('div','','gear-summary');
 let member=selected-1,slot='accessory';
 const choose=element('div','','gear-browser');
 choose.append(search,choices);
 pane.append(choose,description);
 const apply=button('应用配装',()=>{onApply(drafts,member+1);dialog.close();},'primary');
 const footer=element('div','','gear-footer');
 const status=element('div','','gear-status');
 status.setAttribute('role','status');
 footer.append(button('恢复默认',()=>{const unit=units[member];drafts[member]=recommendedEquipment(drafts[member],catalog,unit.hero,unit.leader);render();status.textContent='已恢复默认配装。';}),apply);
 host.replaceChildren(heroList,slotList,pane,summary,status,footer);
 const setSlot=id=>{
  const draft=drafts[member];
  if(slot in cardIndex)draft.cards[cardIndex[slot]]=id;
  else draft[slot]=id;
  if(slot==='accessory')delete draft.secondary;
  if(slot==='shield')delete draft.shieldSecondary;
  if(slot==='relic')delete draft.relicMain;
  status.textContent='';
  drafts[member]=normalizeEquipment(draft,catalog,units[member].hero);
  render();
 };
 function renderChoices() {
  const selectedId=getId(drafts[member],slot),query=search.value.trim().toLowerCase();
  const translate=GTI18n.translate;
  const rows=Object.values(catalog[group(slot)]).filter(row=>{
   if(!query)return true;
   const labels=[row.name,...[...row.options??[],...row.fixed??[]].map(r=>optionText(r,catalog))];
   return [String(row.id),...labels,...labels.map(translate)].some(label=>label.toLowerCase().includes(query));
  });
  rows.sort((a,b)=>b.rarity-a.rarity||translate(a.name).localeCompare(translate(b.name),GTI18n.locale));
  const available=[{id:0,name:'空槽'},...rows];
  choices.replaceChildren(...available.map(row=>{
   const b=button('',()=>setSlot(row.id),'gear-choice');
   b.dataset.item=row.id;
   b.setAttribute('aria-pressed',String(row.id===selectedId));
   if(row.icon){const canvas=Object.assign(element('canvas'),{width:32,height:32});canvas.setAttribute('aria-hidden','true');b.append(canvas);itemIcon(canvas,row.icon).catch(()=>{});}
   b.append(element('span',`${row.name}${row.rarity!==undefined?` · ${row.rarity+1} 星`:''}`));
   return b;
  }));
  if(!rows.length&&query)choices.append(element('p','没有匹配装备'));
 }
 function renderDetail() {
  const draft=drafts[member],row=catalog[group(slot)][getId(draft,slot)];
  description.replaceChildren(element('h3',row?.name??'空槽'));
  if(row) {
   if(row.level)description.append(element('small',`Lv.${row.level}`));
   if(row.defense)description.append(element('p',`装备基础防御 ${row.defense}`));
   const descriptions=[...row.options??[],...row.fixed??[],...row.sub??[]];
   for(const option of descriptions)description.append(element('p',optionText(option,catalog)));
   if((slot==='accessory'||slot==='shield')&&row.selectable.length) {
    const field=slot==='shield'?'shieldSecondary':'secondary';
    description.append(element('h4',`副词条 ${draft[field].length}/${row.maxSecondary}`));
    for(const option of row.selectable) {
     const input=Object.assign(element('input'),{type:'checkbox',checked:draft[field].includes(option.OptionId)});
     input.disabled=!input.checked&&draft[field].length>=row.maxSecondary;
     input.onchange=()=>{
      draft[field]=input.checked?[...draft[field],option.OptionId]:draft[field].filter(id=>id!==option.OptionId);
      renderDetail();
      description.querySelector(`[value="${option.OptionId}"]`)?.focus();
     };
     input.value=option.OptionId;
     const label=element('label','','gear-option');
     label.append(input,element('span',optionText(option,catalog)));
     description.append(label);
    }
   }
   if(slot==='relic') {
    const active=teamRelicOptions(placements,catalog,drafts)[member];
    description.append(element('p',`队伍套装 · ${relicSetText(row.set,catalog)} · ${active?'已激活':'同队四人装备同系列时激活'}`,'gear-set'));
    row.main.forEach((pool,i)=>{
     const label=element('label',`主词条 ${i+1}`,'gear-option');
     const select=element('select');
     for(const option of pool)select.append(new Option(optionText(option,catalog),option.OptionId,false,option.OptionId===draft.relicMain[i]));
     select.onchange=()=>{draft.relicMain[i]=Number(select.value);status.textContent='';renderSummary();};
     label.append(select);
     description.append(label);
    });
    description.append(button('复制满词条遗物到本队',()=>{
     copyTeamRelic(drafts,placements,member,catalog);
     status.textContent=`已把 ${row.name} 和当前满值词条复制给${units[member].team?'敌方':'我方'}全队。`;
     render();
     description.querySelector('.gear-copy-relic')?.focus();
    },'gear-copy-relic'));
   }
  }
  renderSummary();
 }
 function renderSummary() {
  const equipped=gearRows(drafts[member],catalog,units[member].hero).rows.length;
  const relicSet=teamRelicOptions(placements,catalog,drafts)[member];
  const baseline=onPreview(units[member],null),preview=onPreview(units[member],drafts[member],relicSet);
  const values=[['竞技场生命','hp'],['防御','defense'],['每秒伤害','dps'],['恢复能力','recovery']];
  summary.replaceChildren(...values.map(([label,key])=>{
   const change=Math.round(preview[key]-baseline[key]);
   return element('span',`${label} ${Math.round(preview[key]).toLocaleString('zh-CN')}${equipped&&change?` (${change>0?'+':''}${change.toLocaleString('zh-CN')})`:''}`);
  }));
 }
 function render() {
  const offhand=supportsShield(units[member].hero);
  if(!offhand&&slot==='shield'){slot='accessory';search.value='';}
  heroList.replaceChildren(...units.map((u,i)=>{
   const b=button(`${u.team?'敌方':'我方'} · ${u.hero.name}`,()=>{member=i;render();},u.team?'gear-red':'gear-blue');
   b.setAttribute('aria-pressed',String(i===member));
   return b;
  }));
  slotList.classList.toggle('has-shield',offhand);
  const availableSlots=offhand?[...slots,['shield','副手盾牌']]:slots;
  slotList.replaceChildren(...availableSlots.map(([key,heading])=>{
   const row=catalog[group(key)][getId(drafts[member],key)];
   const b=button('',()=>{slot=key;search.value='';choices.scrollTop=0;render();});
   b.dataset.slot=key;
   b.setAttribute('aria-pressed',String(key===slot));
   b.append(element('strong',heading),element('small',row?.name??'空槽'));
   return b;
  }));
  renderChoices();
  renderDetail();
 }
 search.oninput=()=>{choices.scrollTop=0;renderChoices();};
 addEventListener('gt-language-change',renderChoices);
 dialog.addEventListener('close',()=>removeEventListener('gt-language-change',renderChoices),{once:true});
 render();
 dialog.showModal();
}
