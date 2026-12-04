// V112 follow-up: keep mouse coordinates distinct from scrollY, capture geometry/status. V108 diagnostic only. Never merge. Instrument a disposable exact checkout, not the product.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
const path=process.argv[2];
let source=readFileSync(path,'utf8');
function replaceOnce(a,b){
  assert.equal(source.split(a).length,2,'Expected unique instrumentation anchor: '+a);
  source=source.replace(a,()=>b);
}
function probe(){
  const trace=[];
  const add=(kind,data={})=>{trace.push({t:Math.round(performance.now()*10)/10,kind,...data});if(trace.length>2400)trace.shift();};
  const label=e=>e instanceof Element ? [e.tagName,e.id,e.closest('button')?.dataset.facility||'',e.closest('button')?.id||''].join(':') : String(e?.nodeName||'');
  const snap=()=>({ready:document.readyState,y:scrollY,focus:label(document.activeElement),
    inv:document.getElementById('inventory-panel')?.hidden,
    status:document.getElementById('player-summary')?.hidden,
    shops:document.getElementById('facility-pane-shops')?.hidden,
    guide:document.getElementById('solo-play-guide')?.hidden,
    game:document.getElementById('game')?.hidden,
    dialog:document.getElementById('result-dialog')?.open,
    tab:document.querySelector('#profile-view-tabs [aria-selected="true"]')?.id,
    compact:document.getElementById('compact-status')?.hidden});
  const event=e=>{const x=e.clientX,y=e.clientY;add(e.type,{target:label(e.target),trusted:e.isTrusted,clientX:x,clientY:y,
    hit:Number.isFinite(x)&&Number.isFinite(y)?label(document.elementFromPoint(x,y)):null,targetRect:e.target instanceof Element?(()=>{const r=e.target.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};})():null,
    guideInventoryRect:(()=>{const b=document.querySelector('#solo-play-guide button[data-facility="inventory-panel"]');if(!b)return null;const r=b.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};})(),
    ...snap()});};
  for(const name of ['pointerdown','pointerup','mousedown','mouseup','click','focusin','focusout','readystatechange'])
    document.addEventListener(name,event,{capture:true,passive:true});
  let lastScroll=-Infinity;
  document.addEventListener('scroll',()=>{if(performance.now()-lastScroll>=40){lastScroll=performance.now();add('scroll',snap());}},{capture:true,passive:true});
  const ids=new Set(['inventory-panel','player-summary','facility-pane-shops','solo-play-guide','game','result-dialog','profile-tab-inventory','profile-tab-status','compact-status','solo-starter-town']);
  new MutationObserver(records=>{
    for(const r of records)if(ids.has(r.target.id))
      add('attribute',{id:r.target.id,attribute:r.attributeName,old:r.oldValue,current:r.target.getAttribute(r.attributeName),...snap()});
  }).observe(document,{subtree:true,attributes:true,attributeOldValue:true,attributeFilter:['hidden','aria-selected','open']});
  try{new PerformanceObserver(list=>{for(const e of list.getEntries()){
    const u=new URL(e.name,location.href);if(u.origin===location.origin&&u.pathname.startsWith('/api/'))
      add('resource',{path:u.pathname,start:e.startTime,end:e.responseEnd,duration:e.duration,responseStatus:e.responseStatus??null,...snap()});
  }}).observe({type:'resource',buffered:true});}catch(e){add('observer-error',{message:String(e)});}
  window.addEventListener('error',e=>add('error',{message:e.message}));
  window.addEventListener('unhandledrejection',e=>add('rejection',{message:String(e.reason)}));
  window.__v108Trace=()=>({snapshot:snap(),trace});
  add('installed',snap());
}
const navigation='    const navigation=await chrome.send("Page.navigate",{url:web.url});';
// This navigation anchor may recur in other tests; restrict it to the first viewport test.
const first=source.indexOf(navigation);
assert.ok(first>0);
source=source.slice(0,first)+'    await chrome.send("Page.addScriptToEvaluateOnNewDocument",{source:'+JSON.stringify('('+probe.toString()+')()')+'});\n'+source.slice(first);
const hit='  assert.ok(!info.error,"點擊 "+selector+" 受阻："+JSON.stringify(info));';
replaceOnce(hit,'  if(selector.includes("solo-play-guide"))console.log("V108_HIT "+JSON.stringify({selector,info,nodeTime:Date.now()}));\n'+hit);
const click='    await click(chrome,\'#solo-play-guide button[data-facility="inventory-panel"]\');';
const check='    assert.equal(await evaluate(chrome,"document.querySelector(\'#inventory-panel\')?.hidden"),false);';
replaceOnce(click+'\n'+check,'    try {\n'+click+'\n'+check+'\n    } finally {\n      try { console.log("V108_TRACE "+JSON.stringify(await evaluate(chrome,"window.__v108Trace?.()"))); } catch(e) { console.log("V108_TRACE_ERROR "+e.message); }\n    }');
writeFileSync(path,source);
console.log('V108 instrumentation applied; original assertion and real mouse sequence preserved');
