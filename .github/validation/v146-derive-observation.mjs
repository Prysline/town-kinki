import assert from "node:assert/strict";
import {readFileSync,writeFileSync} from "node:fs";
const [mode,input,output]=process.argv.slice(2);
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
let derived;
if(mode==="dice-before"){
  const from='if(VARIANT==="after"){assert.equal(x.border,"3px");assert.ok(x.controls.every(c=>c.height>=44&&c.inside),JSON.stringify(x.controls));}';
  const to=from.replace('if(VARIANT==="after")','if(VARIANT==="after"&&process.env.V146_DICE_STYLE!=="before")');
  derived=once(original,from,to);
  assert.equal(once(derived,to,from),original);
}else if(mode==="zero"){
  const from="async function evaluate(cdp,expression){";
  const to="async function v146OriginalEvaluate(cdp,expression){";
  const anchor="async function until(cdp,expression,label){";
  const wrapper=[
    "const v146Snapshot = "+snapshot.toString()+";",
    "async function evaluate(cdp,expression){",
    "  const target=['#solo-continue','#facility-tab-mail'].find(s=>expression.includes(JSON.stringify(s)));",
    "  const probe=!!target&&expression.includes(\"if(!r.width||!r.height)return {error:'zero-size'}\");",
    "  const ready=expression.includes(\"!document.querySelector('#game')?.hidden\")||expression.includes(\"!document.querySelector('#solo-lobby')?.hidden\");",
    "  if(!probe&&!ready)return v146OriginalEvaluate(cdp,expression);",
    "  const selector=probe?target:null;",
    "  const wrapped='(()=>{const value=('+expression+');let observation;try{observation=('+v146Snapshot.toString()+')('+JSON.stringify(selector)+');}catch(e){observation={observerError:String(e)};}return {value,observation};})()';",
    "  const result=await v146OriginalEvaluate(cdp,wrapped);",
    "  assert.ok(result&&Object.hasOwn(result,'value'),'observation wrapper returned original value');",
    "  if(probe||result.value===true)console.log('V146_ZERO_OBS '+JSON.stringify({kind:probe?'click-probe':'readiness-true',selector,expression:ready?expression:null,value:result.value,observation:result.observation,human:false}));",
    "  return result.value;",
    "}",
    ""
  ].join("\n");
  derived=once(once(original,from,to),anchor,wrapper+anchor);
  assert.equal(once(once(derived,wrapper+anchor,anchor),to,from),original);
}else throw Error("unknown mode");
writeFileSync(output,derived,{flag:"wx"});
console.log("V146_DERIVED "+JSON.stringify({mode,reverseExact:true,originalBytes:Buffer.byteLength(original),derivedBytes:Buffer.byteLength(derived)}));
