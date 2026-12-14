// Character display only. The app owns state, visibility, event handlers and render order.
const ABILITY_GROUPS = [
  {label:"頭腦", keys:["kokugo","suugaku","rika","syakai","eigo","ongaku","bijutu"]},
  {label:"身體", keys:["looks","tairyoku","kenkou","speed","power","wanryoku","kyakuryoku"]},
  {label:"其他", keys:["love","unique","etti"]}
];
export function renderCharacterAbilities(stats,{el,labels}){
  const root=el("attributes");
  root.replaceChildren();
  // 原版為分組黃條。正規化到目前最高能力，固定在側欄寬度內，不再用整行 flex 撐開。
  const maximum=Math.max(1,...Object.keys(labels).map(k=>Math.max(0,Number(stats[k])||0)));
  for(const group of ABILITY_GROUPS){
    const section=document.createElement("section");
    section.className="ability-group";
    const heading=document.createElement("h4");
    heading.textContent=group.label;
    section.append(heading);
    const list=document.createElement("div");
    list.className="ability-group-rows";
    for(const key of group.keys){
      const value=Number(stats[key])||0;
      const row=document.createElement("div");
      row.className="ability-row";
      const line=document.createElement("div");
      line.className="ability-row-line";
      const label=document.createElement("span");
      label.textContent=labels[key];
      const amount=document.createElement("strong");
      amount.textContent=String(value);
      const track=document.createElement("div");
      track.className="ability-track";
      track.setAttribute("aria-hidden","true");
      const fill=document.createElement("span");
      fill.style.width=Math.min(100,Math.max(0,value)/maximum*100).toFixed(2)+"%";
      track.append(fill);
      line.append(label,amount);
      row.append(line,track);
      list.append(row);
    }
    section.append(list);
    root.append(section);
  }
}
export function renderCharacterCompactStatus(character,{state,text,money,el}){
  text("compact-character-name",character.name);
  text("compact-body-energy",character.bodyEnergy+" / "+state.maxBodyEnergy);
  text("compact-brain-energy",character.brainEnergy+" / "+state.maxBrainEnergy);
  text("compact-money",money(character.money));
  text("compact-bank",money(character.bank));
  const bodyPercent=state.maxBodyEnergy>0?
    Math.max(0,Math.min(100,character.bodyEnergy/state.maxBodyEnergy*100)):0;
  const brainPercent=state.maxBrainEnergy>0?
    Math.max(0,Math.min(100,character.brainEnergy/state.maxBrainEnergy*100)):0;
  el("body-energy-bar").value=el("compact-body-bar").value=bodyPercent;
  el("brain-energy-bar").value=el("compact-brain-bar").value=brainPercent;
}
