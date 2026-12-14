import assert from "node:assert/strict";
import {readFileSync,writeFileSync} from "node:fs";
import {execFileSync} from "node:child_process";
const path=process.argv[2];
assert.equal(execFileSync("git",["hash-object",path],{encoding:"utf8"}).trim(),"9c5731e395cb350cbf88a3e5704df2f3b33749d9");
let text=readFileSync(path,"utf8");
for(const [old,next] of [["    if(await evaluate(cdp,expression))return;","    if(label===\"建角\"&&expression===\"!document.querySelector('#create')?.hidden\"){\n      const observed=await evaluate(cdp,\"(()=>{const value=(\"+expression+\");const fields=['#create','#create-form','#create-form [name=name]','#create-submit','#game'];return {value,url:location.href,ready:document.readyState,fields:fields.map(s=>{const e=document.querySelector(s);const r=e?.getBoundingClientRect();return {selector:s,exists:!!e,hidden:e?.hidden??null,width:r?.width??null,height:r?.height??null,disabled:e?.disabled??null};})};})()\");\n      console.log(\"V68_WAIT \"+JSON.stringify(observed));\n      if(observed.value)return;\n    }else if(await evaluate(cdp,expression))return;"],["  const result=await evaluate(cdp,\"(function(){const e=document.querySelector(\"+JSON.stringify(selector)+\");\"+\n    \"if(!e)return false;const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;\"+","  let result=await evaluate(cdp,\"(function(){const e=document.querySelector(\"+JSON.stringify(selector)+\");\"+\n    \"if(!e)return {missing:true,url:location.href,ready:document.readyState,create:!!document.querySelector('#create'),form:!!document.querySelector('#create-form'),body:document.body?.tagName??null};const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;\"+"],["  assert.ok(result,\"無法填入表單：\"+selector);","  if(result?.missing){console.log(\"V68_FILL_MISSING \"+JSON.stringify({selector,...result}));result=false;}\n  assert.ok(result,\"無法填入表單：\"+selector);"]]){
 assert.equal(text.split(old).length,2,"exact diagnostic anchor");
 text=text.replace(old,next);
}
writeFileSync(path,text);
