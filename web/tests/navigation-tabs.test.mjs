import test from "node:test";
import assert from "node:assert/strict";
import {applyProfileSelection,applyFacilitySelection,nextNavigationTabIndex} from "../public/modules/navigation-tabs.js";

function fixture(ids){
  const calls=[],nodes=new Map(ids.map(id=>[id,{
    setAttribute(name,value){calls.push([id,name,value]);this[name]=value;},
    focus(options){calls.push([id,"focus",options]);},
    scrollIntoView(options){calls.push([id,"scroll",options]);},
    set tabIndex(v){calls.push([id,"tabIndex",v]);this.index=v;},
    set hidden(v){calls.push([id,"hidden",v]);this.isHidden=v;}
  }]));
  return {calls,nodes,el(id){calls.push(["el",id]);assert.ok(nodes.has(id),id);return nodes.get(id);},setActive(name){calls.push(["active",name]);}};
}
test("M101 導覽：角色狀態與背包屬同一分頁權威、原 DOM 順序及焦點",()=>{
  const PROFILE_VIEWS=["status","inventory","attributes"];
  const f=fixture([...PROFILE_VIEWS.map(n=>"profile-tab-"+n),"player-summary","inventory-panel","attributes-panel"]);
  const deps={el:f.el,PROFILE_VIEWS,setActive:f.setActive,updateCompactVisibility:()=>f.calls.push(["compact"])};
  assert.equal(applyProfileSelection(deps,"not-a-panel"),false);assert.deepEqual(f.calls,[]);
  assert.equal(applyProfileSelection(deps,"inventory",{focus:true}),true);
  assert.deepEqual(f.calls,[
    ["active","inventory"],
    ["el","profile-tab-status"],["profile-tab-status","aria-selected","false"],["profile-tab-status","tabIndex",-1],["el","player-summary"],["player-summary","hidden",true],
    ["el","profile-tab-inventory"],["profile-tab-inventory","aria-selected","true"],["profile-tab-inventory","tabIndex",0],["el","inventory-panel"],["inventory-panel","hidden",false],
    ["el","profile-tab-attributes"],["profile-tab-attributes","aria-selected","false"],["profile-tab-attributes","tabIndex",-1],["el","attributes-panel"],["attributes-panel","hidden",true],
    ["el","profile-tab-inventory"],["profile-tab-inventory","focus",{preventScroll:true}],["compact"]
  ]);
  f.calls.length=0;assert.equal(applyProfileSelection(deps,"status"),true);
  assert.equal(f.nodes.get("player-summary").isHidden,false);assert.equal(f.nodes.get("inventory-panel").isHidden,true);
  assert.ok(!f.calls.some(c=>c[1]==="focus"));assert.deepEqual(f.calls.at(-1),["compact"]);
});
test("M101 導覽：設施分頁原狀態寫入、ARIA／hidden、焦點及捲動次序",()=>{
  const FACILITY_TAB_NAMES=["house","jobs","bank"];
  const f=fixture([...FACILITY_TAB_NAMES.flatMap(n=>["facility-tab-"+n,"facility-pane-"+n]),"facility-tabs"]);
  const deps={el:f.el,FACILITY_TAB_NAMES,setActive:f.setActive};
  assert.equal(applyFacilitySelection(deps,"invalid"),false);assert.deepEqual(f.calls,[]);
  assert.equal(applyFacilitySelection(deps,"bank",{focusTab:true,scroll:true}),true);
  assert.deepEqual(f.calls,[
    ["active","bank"],
    ["el","facility-tab-house"],["el","facility-pane-house"],["facility-tab-house","aria-selected","false"],["facility-tab-house","tabIndex",-1],["facility-pane-house","hidden",true],
    ["el","facility-tab-jobs"],["el","facility-pane-jobs"],["facility-tab-jobs","aria-selected","false"],["facility-tab-jobs","tabIndex",-1],["facility-pane-jobs","hidden",true],
    ["el","facility-tab-bank"],["el","facility-pane-bank"],["facility-tab-bank","aria-selected","true"],["facility-tab-bank","tabIndex",0],["facility-pane-bank","hidden",false],
    ["el","facility-tab-bank"],["facility-tab-bank","focus",{preventScroll:true}],["el","facility-tabs"],["facility-tabs","scroll",{behavior:"smooth",block:"start"}]
  ]);
  f.calls.length=0;applyFacilitySelection(deps,"jobs");assert.equal(f.nodes.get("facility-pane-jobs").isHidden,false);
  assert.ok(!f.calls.some(c=>["focus","scroll"].includes(c[1])));assert.deepEqual(f.calls.at(-1),["el","facility-tab-jobs"]);
});
test("M101 導覽：原 Home／End、左右鍵環繞及既有失效 active 邊界",()=>{
  for(const names of [["status","inventory","attributes"],["house","dining","shops","games","training","jobs","bank","hospital","onsen","events","battle","mail"]]){
    for(const active of [...names,"missing"]){
      for(const key of ["Home","End","ArrowRight","ArrowLeft"]){
        const index=names.indexOf(active);
        const original=key==="Home"?0:key==="End"?names.length-1:(index+(key==="ArrowRight"?1:-1)+names.length)%names.length;
        assert.equal(nextNavigationTabIndex(names,active,key),original);
      }
    }
    assert.equal(nextNavigationTabIndex(names,names[0],"ArrowLeft"),names.length-1);
    assert.equal(nextNavigationTabIndex(names,names.at(-1),"ArrowRight"),0);
  }
});
