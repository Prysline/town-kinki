import assert from "node:assert/strict";
import {readFileSync,writeFileSync} from "node:fs";
const [src,dst]=process.argv.slice(2);
const original=readFileSync(src,"utf8");
const anchor="async function previewMapWheel(cdp,axis){";
assert.equal(original.split(anchor).length,2);
const end="async function closeResult(cdp)";
assert.equal(original.split(end).length,2);
const wrapper=`
async function previewMapWheel(cdp,axis){
  const names=new Map(), samples=[];
  let started=false, failure=null, instrumentationError=null;
  const off=cdp.onEvent("Tracing.dataCollected",({value=[]})=>{
    for(const e of value){
      const n=String(e.name??"");
      if(!/wheel|scroll|gesture|inputlatency|inputhandler|eventlatency|hit.?test|dispatch/i.test(n))continue;
      names.set(n,(names.get(n)??0)+1);
      if(samples.length<160)samples.push({name:n,cat:e.cat,ph:e.ph,ts:e.ts,dur:e.dur,pid:e.pid,tid:e.tid});
    }
  });
  try{
    await cdp.send("Tracing.start",{categories:"input,latencyInfo,cc,benchmark,devtools.timeline",options:"record-as-much-as-possible",transferMode:"ReportEvents"});
    started=true;
  }catch(e){instrumentationError=String(e);}
  try{await v156OriginalPreviewMapWheel(cdp,axis);}
  catch(e){failure=e;}
  finally{
    if(started){
      try{
        const done=cdp.waitForEvent("Tracing.tracingComplete");
        await cdp.send("Tracing.end");
        const completion=await done;
        console.log("V156_U2A_TRACE "+JSON.stringify({axis,originalPassed:!failure,traceDataLoss:completion.dataLossOccurred??null,counts:[...names],samples,human:false,historyRootProven:false}));
      }catch(e){instrumentationError=String(e);}
    }
    off();
    if(instrumentationError)console.log("V156_U2A_TRACE_ERROR "+JSON.stringify({axis,error:instrumentationError,originalPassed:!failure}));
  }
  if(failure)throw failure;
  if(instrumentationError)throw Error("V156 diagnostic instrumentation failed: "+instrumentationError);
}
`;
const derived=original.replace(anchor,"async function v156OriginalPreviewMapWheel(cdp,axis){").replace(end,wrapper+end);
assert.equal(derived.replace(wrapper,"").replace("async function v156OriginalPreviewMapWheel(cdp,axis){",anchor),original);
writeFileSync(dst,derived,{flag:"wx"});
console.log("V156_DERIVED "+JSON.stringify({reverseExact:true,originalBytes:Buffer.byteLength(original),derivedBytes:Buffer.byteLength(derived)}));
