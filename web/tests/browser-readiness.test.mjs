import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {createFormReady,CREATE_FORM_READY_EXPRESSION} from "./helpers/browser-readiness.mjs";

test("M3 Chrome 建角就緒契約：缺失 DOM、隱藏、不可填寫及實際尺寸不得提前放行",()=>{
  const ready={hidden:false},input={disabled:false,getBoundingClientRect:()=>({width:100,height:20})},submit={disabled:false};
  const cases=[
    ["空白導航文件",{},false],
    ["建角區隱藏",{"#create":{hidden:true}},false],
    ["尚未建立名稱欄",{"#create":ready},false],
    ["名稱欄停用",{"#create":ready,"#create-form [name=name]":{...input,disabled:true},"#create-submit":submit},false],
    ["名稱欄寬度零",{"#create":ready,"#create-form [name=name]":{...input,getBoundingClientRect:()=>({width:0,height:20})},"#create-submit":submit},false],
    ["名稱欄高度零",{"#create":ready,"#create-form [name=name]":{...input,getBoundingClientRect:()=>({width:100,height:0})},"#create-submit":submit},false],
    ["提交按鈕尚未建立",{"#create":ready,"#create-form [name=name]":input},false],
    ["欄位可操作",{"#create":ready,"#create-form [name=name]":input,"#create-submit":submit},true],
    ["填名前表單尚未有效",{"#create":ready,"#create-form [name=name]":input,"#create-submit":{disabled:true}},true]
  ];
  for(const [label,elements,expected] of cases){
    const document={querySelector:selector=>elements[selector]??null};
    assert.equal(createFormReady(document),expected,label);
    assert.equal(vm.runInNewContext(CREATE_FORM_READY_EXPRESSION,{document}),expected,label+"｜實際 CDP expression");
  }
});
