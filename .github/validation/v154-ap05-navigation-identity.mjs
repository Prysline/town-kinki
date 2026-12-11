import assert from "node:assert/strict";
import {readFileSync,writeFileSync} from "node:fs";
const [input,output]=process.argv.slice(2);
const original=readFileSync(input,"utf8");
function once(s,from,to){assert.equal(s.split(from).length,2,"exact unique transform anchor");return s.replace(from,to);}
const from="async function evaluate(cdp,expression){";
const to="async function v154OriginalEvaluate(cdp,expression){";
const anchor="async function until(cdp,expression,label){";
const wrapper=[
"const v154Snapshot = function snap(){\n  const nodes={};\n  for(const id of [\"game\",\"solo-lobby\",\"solo-continue\"]){\n    const e=document.getElementById(id),ancestors=[];\n    for(let n=e;n&&ancestors.length<10;n=n.parentElement){const r=n.getBoundingClientRect();ancestors.push({id:n.id,tag:n.tagName,hidden:n.hidden,width:r.width,height:r.height,display:getComputedStyle(n).display});}\n    nodes[id]={exists:!!e,ancestors};\n  }\n  return {origin:performance.timeOrigin,now:performance.now(),ready:document.readyState,nodes,samples:window.__v154NavigationSamples??null,state:performance.getEntriesByType(\"resource\").filter(r=>{try{return new URL(r.name).pathname===\"/api/state\";}catch{return false;}}).slice(-4).map(r=>({start:r.startTime,end:r.responseEnd,status:r.responseStatus??null}))};\n};",
"async function evaluate(cdp,expression){",
"  const ready=expression.includes(\"!document.querySelector('#game')?.hidden\")||expression.includes(\"!document.querySelector('#solo-lobby')?.hidden\");",
"  const probe=expression.includes(JSON.stringify('#solo-continue'))&&expression.includes(\"if(!r.width||!r.height)return {error:'zero-size'}\");",
"  if(!ready&&!probe)return v154OriginalEvaluate(cdp,expression);",
"  const wrapped='(()=>{const value=('+expression+');let observation;try{observation=('+v154Snapshot.toString()+')();}catch(e){observation={error:String(e)};}return {value,observation};})()';",
"  const result=await v154OriginalEvaluate(cdp,wrapped);",
"  assert.ok(result&&Object.hasOwn(result,'value'));",
"  console.log('V154_AP05_EVAL '+JSON.stringify({kind:probe?'click-probe':'predicate',expression:ready?expression:null,value:result.value,observation:result.observation}));",
"  return result.value;",
"}",""].join("\n");
const mark='test("Chrome AP-05：四城已保存地圖的 C8 與其他溫泉格、C 聯賽入口及新版靜態資源快取"';
const setup="    const observed=[];";
const setupNew=setup+"\n    await chrome.send('Page.addScriptToEvaluateOnNewDocument',{source:"+"\"(function traceInit(){\\n  const samples=[];\\n  function sample(reason){\\n    const g=document.querySelector(\\\"#game\\\"),l=document.querySelector(\\\"#solo-lobby\\\"),c=document.querySelector(\\\"#solo-continue\\\");\\n    const v={reason,now:performance.now(),origin:performance.timeOrigin,ready:document.readyState,game:g?g.hidden:null,lobby:l?l.hidden:null,continueExists:!!c,legacyReady:!g?.hidden||!l?.hidden,legacyContinue:!l?.hidden,existsReady:g?.hidden===false||l?.hidden===false,existsContinue:l?.hidden===false};\\n    const last=samples.at(-1);\\n    if(samples.length<32&&(!last||[\\\"ready\\\",\\\"game\\\",\\\"lobby\\\",\\\"continueExists\\\"].some(k=>v[k]!==last[k])))samples.push(v);\\n  }\\n  Object.defineProperty(window,\\\"__v154NavigationSamples\\\",{value:samples});\\n  sample(\\\"new-document\\\");\\n  new MutationObserver(()=>sample(\\\"mutation\\\")).observe(document,{subtree:true,childList:true,attributes:true,attributeFilter:[\\\"hidden\\\"]});\\n  document.addEventListener(\\\"readystatechange\\\",()=>sample(\\\"readystatechange\\\"));\\n})()\""+"});";
const reload='      await chrome.send("Page.reload");';
const before= "      const previousOrigin=await v154OriginalEvaluate(chrome,'performance.timeOrigin');\n      console.log('V154_AP05_PRE '+JSON.stringify({townId,previousOrigin}));\n"+reload;
const get="      const state=await get();";
const after=get+"\n      const nav=await v154OriginalEvaluate(chrome,'('+v154Snapshot.toString()+')()');\n      console.log('V154_AP05_POST '+JSON.stringify({townId,previousOrigin,newDocument:nav.origin!==previousOrigin,nav,human:false,controlledObserver:true}));";
const wrapped=once(once(original,from,to),anchor,wrapper+anchor);
const parts=wrapped.split(mark);assert.equal(parts.length,2);
const tail=once(once(once(parts[1],setup,setupNew),reload,before),get,after);
const derived=parts[0]+mark+tail;
const reverse=parts[0]+mark+once(once(once(tail,after,get),before,reload),setupNew,setup);
assert.equal(once(once(reverse,wrapper+anchor,anchor),to,from),original);
writeFileSync(output,derived,{flag:"wx"});
console.log("V154_DERIVED "+JSON.stringify({reverseExact:true,originalBytes:Buffer.byteLength(original),derivedBytes:Buffer.byteLength(derived)}));
