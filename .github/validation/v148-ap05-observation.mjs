import assert from "node:assert/strict";
import {readFileSync,writeFileSync} from "node:fs";
const [input,output]=process.argv.slice(2);
const original=readFileSync(input,"utf8");
function once(s,from,to){
  assert.equal(s.split(from).length,2,"exact unique transform anchor");
  return s.replace(from,to);
}
function snapshot(selector){
  const desc=e=>{
    if(!e)return null;
    const ancestors=[];
    for(let n=e;n&&ancestors.length<12;n=n.parentElement){
      const r=n.getBoundingClientRect(),s=getComputedStyle(n);
      ancestors.push({tag:n.tagName,id:n.id,hidden:n.hidden,display:s.display,visibility:s.visibility,width:r.width,height:r.height});
    }
    const r=e.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
    const hit=r.width&&r.height&&x>=0&&y>=0&&x<innerWidth&&y<innerHeight?document.elementFromPoint(x,y):null;
    return {disabled:!!e.disabled,ancestors,hit:hit?{id:hit.id,tag:hit.tagName}:null};
  };
  const selectors=[...new Set([selector,"#game","#solo-lobby","#auth","#solo-continue","#facility-tab-mail"].filter(Boolean))];
  return {readyState:document.readyState,path:location.pathname,timeOrigin:performance.timeOrigin,now:performance.now(),
    navigation:performance.getEntriesByType("navigation").map(n=>({type:n.type,domInteractive:n.domInteractive,domContentLoaded:n.domContentLoadedEventEnd,loadEnd:n.loadEventEnd})),
    stateResources:performance.getEntriesByType("resource").filter(r=>{try{return new URL(r.name).pathname==="/api/state";}catch{return false;}}).slice(-4).map(r=>({start:r.startTime,responseEnd:r.responseEnd,status:r.responseStatus??null})),
    nodes:Object.fromEntries(selectors.map(s=>[s,desc(document.querySelector(s))]))};
}
const from="async function evaluate(cdp,expression){";
const to="async function v148OriginalEvaluate(cdp,expression){";
const anchor="async function until(cdp,expression,label){";
const wrapper=[
  "const v148Snapshot = "+snapshot.toString()+";",
  "async function evaluate(cdp,expression){",
  "  const target=expression.includes(JSON.stringify('#solo-continue'));",
  "  const probe=target&&expression.includes(\"if(!r.width||!r.height)return {error:'zero-size'}\");",
  "  const ready=expression.includes(\"!document.querySelector('#game')?.hidden\")||expression.includes(\"!document.querySelector('#solo-lobby')?.hidden\");",
  "  if(!probe&&!ready)return v148OriginalEvaluate(cdp,expression);",
  "  const wrapped='(()=>{const value=('+expression+');let observation;try{observation=('+v148Snapshot.toString()+')('+JSON.stringify(probe?'#solo-continue':null)+');}catch(e){observation={observerError:String(e)};}return {value,observation};})()';",
  "  const result=await v148OriginalEvaluate(cdp,wrapped);",
  "  assert.ok(result&&Object.hasOwn(result,'value'),'observation returned original value');",
  "  console.log('V148_AP05_OBS '+JSON.stringify({kind:probe?'click-probe':'readiness',expression:ready?expression:null,value:result.value,observation:result.observation,human:false,controlled:process.env.V148_MODE==='latency'}));",
  "  return result.value;",
  "}",
  ""
].join("\n");
const mark="test(\"Chrome AP-05：四城已保存地圖的 C8 與其他溫泉格、C 聯賽入口及新版靜態資源快取\"";
const reload="      await chrome.send(\"Page.reload\");";
const wait="      await until(chrome,\"!document.querySelector('#game')?.hidden&&Boolean(document.querySelector('#town-map button[aria-label^=\\\"C8：\\\"]'))\",\"四城地圖已呈現\");";
const beforeReload=[
  "      const witness=await v148OriginalEvaluate(chrome,\x60(()=>{const empty=document.implementation.createHTMLDocument('controlled empty document');const game=empty.querySelector('#game'),lobby=empty.querySelector('#solo-lobby');return {missingBoth:!game&&!lobby,legacyReady:!game?.hidden||!lobby?.hidden,legacyContinue:!lobby?.hidden,existsReady:game?.hidden===false||lobby?.hidden===false,existsContinue:lobby?.hidden===false,real:("+v148Snapshot.toString()+")('#solo-continue')};})()\x60);",
  "      assert.equal(witness.missingBoth,true);assert.equal(witness.legacyReady,true);assert.equal(witness.legacyContinue,true);assert.equal(witness.existsReady,false);assert.equal(witness.existsContinue,false);",
  "      console.log('V148_RELOAD_PRE '+JSON.stringify({townId,witness,controlledEmptyDocument:true,latency:process.env.V148_MODE==='latency'}));",
  "      if(process.env.V148_MODE==='latency'){await chrome.send('Network.enable');await chrome.send('Network.emulateNetworkConditions',{offline:false,latency:750,downloadThroughput:-1,uploadThroughput:-1});}",
  reload
].join("\n");
const afterWait=wait+"\n      if(process.env.V148_MODE==='latency')await chrome.send('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});";
const wrapped=once(once(original,from,to),anchor,wrapper+anchor);
const parts=wrapped.split(mark);assert.equal(parts.length,2);
const tail=once(once(parts[1],reload,beforeReload),wait,afterWait);
const derived=parts[0]+mark+tail;
const restored=parts[0]+mark+once(once(tail,afterWait,wait),beforeReload,reload);
assert.equal(once(once(restored,wrapper+anchor,anchor),to,from),original);
writeFileSync(output,derived,{flag:"wx"});
console.log("V148_DERIVED "+JSON.stringify({reverseExact:true,originalBytes:Buffer.byteLength(original),derivedBytes:Buffer.byteLength(derived)}));
