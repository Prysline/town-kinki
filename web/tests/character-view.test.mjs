import test from "node:test";
import assert from "node:assert/strict";
import {renderCharacterAbilities,renderCharacterCompactStatus} from "../public/modules/character-view.js";

test("M48 角色能力顯示：原分組順序、文字、安全 DOM 與正規化條",()=>{
  class Element {
    constructor(tag){this.tag=tag;this.children=[];this.style={};this.attrs={};}
    append(...nodes){this.children.push(...nodes);}
    replaceChildren(){this.children=[];}
    setAttribute(key,value){this.attrs[key]=value;}
  }
  const previous=Object.getOwnPropertyDescriptor(globalThis,"document");
  const root=new Element("root");
  Object.defineProperty(globalThis,"document",{configurable:true,value:{createElement:tag=>new Element(tag)}});
  try{
    const groups=[["kokugo","suugaku","rika","syakai","eigo","ongaku","bijutu"],["looks","tairyoku","kenkou","speed","power","wanryoku","kyakuryoku"],["love","unique","etti"]];
    const labels=Object.fromEntries(groups.flat().map(k=>[k,k==="kokugo"?"<角色>":k]));
    const stats={kokugo:10,power:20,suugaku:-2,love:"5",unique:"bad"};
    renderCharacterAbilities(stats,{el:id=>{assert.equal(id,"attributes");return root;},labels});
    assert.deepEqual(root.children.map(s=>s.children[0].textContent),["頭腦","身體","其他"]);
    const rows=root.children.flatMap(s=>s.children[1].children);
    assert.deepEqual(rows.map(r=>r.children[0].children[0].textContent),groups.flat().map(k=>labels[k]));
    assert.deepEqual(rows.map(r=>r.children[0].children[1].textContent),groups.flat().map(k=>String(Number(stats[k])||0)));
    assert.deepEqual(rows.map(r=>r.children[1].children[0].style.width),groups.flat().map(k=>((Math.max(0,Number(stats[k])||0)/20)*100).toFixed(2)+"%"));
    assert.ok(rows.every(r=>r.className==="ability-row"&&r.children[1].attrs["aria-hidden"]==="true"));
    renderCharacterAbilities({},{el:()=>root,labels});
    assert.equal(root.children.length,3);
    assert.ok(root.children.flatMap(s=>s.children[1].children).every(r=>r.children[1].children[0].style.width==="0.00%"));
  }finally{if(previous)Object.defineProperty(globalThis,"document",previous);else delete globalThis.document;}
});

test("M48 固定角色摘要：保留顯示欄位、能量夾限與即時上限",()=>{
  const fields=new Map(),bars={"compact-body-bar":{},"compact-brain-bar":{},"body-energy-bar":{},"brain-energy-bar":{}};
  const deps={state:{maxBodyEnergy:100,maxBrainEnergy:40},text:(id,value)=>fields.set(id,value),money:n=>n+" 元",el:id=>bars[id]};
  const character={name:"角色",bodyEnergy:120,brainEnergy:-3,money:8,bank:9};
  renderCharacterCompactStatus(character,deps);
  assert.deepEqual([...fields],[["compact-character-name","角色"],["compact-body-energy","120 / 100"],["compact-brain-energy","-3 / 40"],["compact-money","8 元"],["compact-bank","9 元"]]);
  assert.equal(bars["compact-body-bar"].value,100);
  assert.equal(bars["compact-brain-bar"].value,0);
  assert.equal(bars["body-energy-bar"].value,100);
  assert.equal(bars["brain-energy-bar"].value,0);
  deps.state={maxBodyEnergy:0,maxBrainEnergy:80};
  renderCharacterCompactStatus({...character,brainEnergy:20},deps);
  assert.equal(bars["compact-body-bar"].value,0);
  assert.equal(bars["compact-brain-bar"].value,25);
  assert.equal(bars["body-energy-bar"].value,0);
  assert.equal(bars["brain-energy-bar"].value,25);
  assert.equal(fields.get("compact-brain-energy"),"20 / 80");
});
