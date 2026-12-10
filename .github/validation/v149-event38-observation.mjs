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
  "  console.log('V149_EVENT38_OBS '+JSON.stringify({kind:probe?'click-probe':'readiness',expression:ready?expression:null,value:result.value,observation:result.observation,human:false,controlled:process.env.V148_MODE==='latency'}));",
  "  return result.value;",
  "}",
  ""
].join("\n");
const mark='test("Chrome 戰鬥事件 #38：真實事件結算後的彈窗與375px背包"';
const anchorReload='    await chrome.send("Page.reload");await until(chrome,"!document.querySelector(\'#game\')?.hidden||!document.querySelector(\'#solo-lobby\')?.hidden","重載角色");';
const insert='    console.log("V149_EVENT38_PRE "+JSON.stringify(await v148OriginalEvaluate(chrome,"("+v148Snapshot.toString()+")("+JSON.stringify("#solo-continue")+")")));\n'+anchorReload;
const wrapped=once(once(original,from,to),anchor,wrapper+anchor);
const parts=wrapped.split(mark);assert.equal(parts.length,2);
const tail=once(parts[1],anchorReload,insert);
const derived=parts[0]+mark+tail;
const restored=parts[0]+mark+once(tail,insert,anchorReload);
assert.equal(once(once(restored,wrapper+anchor,anchor),to,from),original);
writeFileSync(output,derived,{flag:"wx"});
console.log("V149_DERIVED "+JSON.stringify({reverseExact:true,originalBytes:Buffer.byteLength(original),derivedBytes:Buffer.byteLength(derived)}));
