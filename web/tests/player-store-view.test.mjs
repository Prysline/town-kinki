import test from "node:test";
import assert from "node:assert/strict";
import {renderPlayerStoreView} from "../public/modules/player-store-view.js";

test("M1 住宅商店顯示保留 A 店主／配偶管理、訪客隔離、即時報價及原操作參數",()=>{
  class Element {
    constructor(tag){this.tag=tag;this.children=[];this.events={};this.value="";this.textContent="";}
    append(...nodes){for(const node of nodes){if(this.tag==="select"&&this.children.length===0)this.value=node.value;this.children.push(node);}}
    addEventListener(name,fn){this.events[name]=fn;}
    setAttribute(name,value){this[name]=value;}
  }
  function descendants(node){return node.children.flatMap(child=>[child,...descendants(child)]);}
  const previous=globalThis.document;
  globalThis.document={createElement:tag=>new Element(tag)};
  try{
    const item={sku:"wholesale-test",name:"りんご",category:"食品",price:500,stock:3,basePrice:250,min:400,max:600};
    let state={character:{money:1000,bank:2000},classroomCreditCards:[{sourceLine:7,name:"クレジットカード"}],playerShopSales:[]};
    const calls=[];
    for(const [owner,spouse] of [[true,false],[false,true],[false,false]]){
      const body=new Element("div");
      renderPlayerStoreView({body,view:{owner,spouse,houseId:42,shop:{title:"住宅商店",category:"食品",items:[item]}},getState:()=>state,money:String,
        openWholesale:id=>calls.push(["wholesale",id]),buyFromPlayerRoom:(...args)=>calls.push(["buy",...args]),setPlayerRoomPrice:(...args)=>calls.push(["price",...args])});
      const nodes=descendants(body);
      const manage=nodes.find(e=>e.tag==="button"&&e.textContent==="前往問屋／管理商店庫存");
      const set=nodes.find(e=>e.tag==="button"&&e.textContent==="變更售價");
      const input=nodes.find(e=>e.tag==="input");
      assert.equal(Boolean(manage),owner||spouse);
      assert.equal(Boolean(set),owner||spouse);
      assert.equal(Boolean(input),owner||spouse);
      if(owner||spouse){
        assert.ok(nodes.some(e=>e.textContent.startsWith("店主／配偶調整單價")));
        manage.events.click();input.value="550";set.events.click();
        assert.deepEqual(calls.splice(0),[["wholesale",42],["price",item,550]]);
      }
      const [qty,pay]=nodes.filter(e=>e.tag==="select");
      const button=nodes.find(e=>e.tag==="button"&&["購買商品","無法購買"].includes(e.textContent));
      assert.equal(qty.children[3].disabled,true);
      assert.equal(button.disabled,false);
      state={...state,character:{money:0,bank:2000}};qty.events.change();
      assert.equal(button.disabled,true);
      pay.value="card:7";pay.events.change();
      assert.equal(button.disabled,false);
      button.events.click();
      assert.deepEqual(calls.splice(0),[["buy",item,1,"bank",7]]);
      state={...state,character:{money:1000,bank:2000}};
    }
  }finally{if(previous===undefined)delete globalThis.document;else globalThis.document=previous;}
});
