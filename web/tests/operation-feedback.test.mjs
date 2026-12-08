import test from "node:test";
import assert from "node:assert/strict";
import {createOperationFeedback} from "../public/modules/operation-feedback.js";

function harness(){
  const listeners=new Map(),nodes=new Map(),trace=[];
  function node(name,ancestors={}){
    return {name,isConnected:true,disabled:false,open:false,children:[],attrs:{},className:"",
      closest(selector){return ancestors[selector]??null;},
      classList:{toggle(key,value){trace.push(["toggle",name,key,value]);}},
      setAttribute(key,value){this.attrs[key]=value;},
      addEventListener(type,fn){listeners.set(name+":"+type,fn);},
      append(child){child.parent=this;this.children.push(child);trace.push(["append",name]);},
      insertAdjacentElement(where,child){child.previousElementSibling=this;child.parent=this;this.children.push(child);trace.push(["insert",name,where]);},
      remove(){this.isConnected=false;trace.push(["remove",name]);},
      scrollIntoView(opts){trace.push(["scroll",name,opts]);},
      focus(opts){trace.push(["focus",name,opts]);},
      showModal(){this.open=true;trace.push(["modal",name]);},
      close(){this.open=false;listeners.get(name+":close")?.();}};
  }
  const el=id=>{if(!nodes.has(id))nodes.set(id,node(id));return nodes.get(id);};
  const doc={activeElement:node("active"),addEventListener(type,fn,capture){assert.equal(capture,true);listeners.set("document:"+type,fn);},createElement(tag){assert.equal(tag,"p");const n=node("note");n.closest=selector=>n.parent?.closest(selector)??null;return n;}};
  const controller=createOperationFeedback({document:doc,el,text:(id,v)=>{el(id).textContent=v;}});
  const event=(type,target,submitter)=>listeners.get("document:"+type)({type,target,submitter});
  return {node,el,doc,controller,event,trace,listeners};
}

test("M63 共用操作回饋：登入及銀行 change 不移除提示，下一次明確送出才清除",()=>{
  const h=harness(),login=h.node("login"),password=h.node("password",{"#login-form":login,"form":login}),submit=h.node("submit",{"#login-form":login,"form":login});
  h.event("submit",login,submit);assert.equal(h.controller.showInlineFeedback("拒絕",true),true);
  const first=login.children[0];assert.equal(first.attrs.role,"alert");assert.equal(first.textContent,"拒絕");
  h.event("change",password);assert.equal(first.isConnected,true);
  h.event("submit",login,submit);assert.equal(first.isConnected,false);
  const bank=h.node("bank"),form1=h.node("deposit",{"#bank-panel":bank}),form2=h.node("withdraw",{"#bank-panel":bank});
  const input1=h.node("amount1",{"#bank-panel":bank,"form":form1}),input2=h.node("amount2",{"#bank-panel":bank,"form":form2});
  h.event("submit",form1,input1);h.controller.showInlineFeedback("存款錯誤",true);
  const bankNote=form1.children[0];h.event("change",input2);assert.equal(bankNote.isConnected,true);
  h.event("submit",form2,input2);assert.equal(bankNote.isConnected,false);
  assert.equal(h.controller.showInlineFeedback("已完成",false),true);assert.equal(form2.children[0].attrs.role,"status");
});

test("M63 共用操作回饋：原 form/tile/section 優先、文字安全、隱藏或離線來源拒絕",()=>{
  const h=harness(),tile=h.node("tile"),section=h.node("section"),form=h.node("form");
  const origin=h.node("origin",{"form":form,".training-tile":tile,".solo-time-panel":section});
  assert.equal(h.controller.showInlineFeedback("<b>原文字</b>",false,origin),true);
  const note=form.children[0];assert.equal(note.textContent,"<b>原文字</b>");assert.equal(note.className,"operation-feedback");
  assert.deepEqual(h.trace.at(-1),["scroll","note",{block:"nearest",behavior:"auto"}]);
  assert.equal(h.controller.showInlineFeedback("tile",true,h.node("tile-btn",{".training-tile":tile})),true);
  assert.equal(note.isConnected,false);assert.equal(tile.children[0].attrs.role,"alert");
  assert.equal(h.controller.showInlineFeedback("section",false,h.node("section-btn",{".solo-time-panel":section})),true);
  assert.equal(section.children[0].textContent,"section");
  const hidden=h.node("hidden",{"[hidden]":{}}),gone=h.node("gone");gone.isConnected=false;
  assert.equal(h.controller.showInlineFeedback("ignored",true,hidden),false);assert.equal(h.controller.showInlineFeedback("ignored",true,gone),false);
  assert.equal(section.children[0].isConnected,true);
});

test("M63 共用操作回饋：結果對話框只首次捕捉焦點、確認返回且不聚焦失效來源",()=>{
  const h=harness(),origin=h.node("origin"),target=h.node("target",{"button,a,[role=button]":origin});
  h.event("click",target);h.controller.showInlineFeedback("note",false);
  h.controller.showResultDialog("結果","標題",false);
  const dialog=h.el("result-dialog");assert.equal(dialog.open,true);assert.equal(dialog.attrs.role,"dialog");
  assert.equal(h.el("result-dialog-title").textContent,"標題");assert.equal(origin.children[0].isConnected,false);
  const other=h.node("other"),otherTarget=h.node("otherTarget",{"button,a,[role=button]":other});
  h.event("click",otherTarget);h.controller.showResultDialog("拒絕","拒絕標題",true);
  assert.equal(dialog.attrs.role,"alertdialog");assert.equal(h.trace.filter(x=>x[0]==="modal").length,1);
  h.listeners.get("result-dialog-close:click")();assert.equal(dialog.open,false);
  assert.deepEqual(h.trace.at(-1),["focus","origin",{preventScroll:true}]);
  h.controller.showResultDialog("再開","結果",false);other.disabled=true;
  h.listeners.get("result-dialog-close:click")();assert.equal(h.trace.filter(x=>x[0]==="focus").length,1);
});
