import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync,writeFileSync,mkdtempSync,mkdirSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {execFileSync} from "node:child_process";
import {decodeLegacyText} from "../src/engine.mjs";
const bytes=p=>readFileSync(new URL("../../"+p,import.meta.url));
const basicBytes=bytes("basic.cgi"),libBytes=bytes("town_lib.pl");
const basic=decodeLegacyText(basicBytes),lib=decodeLegacyText(libBytes);
const encoding=b=>{try{new TextDecoder("utf-8",{fatal:true}).decode(b);return "utf8";}catch{return "shift_jis";}};
const begin=basic.indexOf("sub item {"),end=basic.indexOf("sub item_do {",begin);
assert.ok(begin>=0&&end>begin);
const item=basic.slice(begin,end);
const start=lib.indexOf("sub syouhin_sprit{"),serializer=lib.indexOf("sub syouhin_temp{",start),stop=lib.indexOf("\n}",serializer);
assert.ok(start>=0&&serializer>start&&stop>serializer);
const codec=lib.slice(start,stop+2);
const NOW=1700000000;
function row(category,name,{dur=3,unit="回",interval=1,last=0,bought=NOW-120,effect="無",comment="<note>"}={}){
 const f=Array(33).fill("0");Object.assign(f,{0:category,1:name,9:effect,17:"30",21:String(dur),22:unit,23:String(interval),26:String(last),29:comment,30:String(bought),31:"10"});
 return f;
}
function invoke(dir,file,at){
 const runner=join(dir,"item.pl");
 // Frozen complete item subroutine and actual decoder/serializer. Stub only UI/date/lock hooks;
 // no substitution of classification, sorting, cleanup, serialization or file writeback.
 writeFileSync(runner,"BEGIN { *CORE::GLOBAL::time = sub () { "+at+" }; }\n"+
  '$k_id="v107"; $botangata="no"; $nijyu_ok="yes"; $oyatu_kisei="no"; $uritobasi_kisei=60; $syokuzi_kankaku=0;'+"\n"+
  'sub error { die join(" ", @_); } sub lock {} sub unlock {} sub header {} sub hooter {} sub byou_hiduke {}'+"\n"+
  codec+"\n"+item+"\n&item;\n");
 execFileSync("perl",[runner],{cwd:dir,env:{...process.env,LC_ALL:"C"},maxBuffer:4*1024*1024});
 return readFileSync(file,"utf8").trimEnd().split("\n").filter(Boolean).map(line=>{
  const fields=line.split("<>");assert.equal(fields.pop(),"");assert.equal(fields.length,33);return fields;
 });
}
test("V107 complete frozen item file rewrite, stable sorting, gift conversion and exact cleanup boundary",()=>{
 const dir=mkdtempSync(join(tmpdir(),"v107-item-")),folder=join(dir,"member","v107"),file=join(folder,"mono.cgi");
 try{
  mkdirSync(folder,{recursive:true});
  const input=[
   row("B","same",{comment:"first",interval:0}),
   row("ギフト商品","gift-high",{dur:5}),
   row("A","expired-day",{dur:1,unit:"日",bought:NOW-86400}),
   row("B","same",{comment:"second"}),
   row("ギフト商品","converted-food",{effect:"食料品"}),
   row("A","expired-count",{dur:0,last:NOW-61}),
   row("ギフト商品","gift-low",{dur:2}),
   row("A","exact-boundary",{dur:0,last:NOW-60}),
   row("A","comment-escape"),
   row("ギフト","unsent",{interval:0})
  ];
  writeFileSync(file,input.map(f=>f.join("<>")+"<>\n").join(""));
  const out=invoke(dir,file,NOW);
  assert.equal(out.length,8);
  assert.deepEqual(out.slice(0,2).map(f=>f[1]),["gift-low","gift-high"]);
  assert.deepEqual(out.filter(f=>f[0]==="A").map(f=>f[1]),["exact-boundary","comment-escape"]);
  assert.deepEqual(out.filter(f=>f[0]==="B").map(f=>f[29]),["first","second"]);
  assert.equal(out.find(f=>f[1]==="converted-food")[0],"食料品");
  assert.equal(out.find(f=>f[1]==="comment-escape")[29],"&lt;note&gt;");
  assert.equal(out.find(f=>f[29]==="first")[23],"<div align=center>ー</div>");
  assert.equal(out.find(f=>f[1]==="unsent")[23],"0");
  assert.equal(out.find(f=>f[1]==="exact-boundary")[21],"0");
  assert.ok(!out.some(f=>["expired-count","expired-day"].includes(f[1])));
  const next=invoke(dir,file,NOW+1);
  assert.equal(next.length,7);assert.ok(!next.some(f=>f[1]==="exact-boundary"));
  assert.deepEqual(next.filter(f=>f[0]==="B").map(f=>f[29]),["first","second"]);
  console.log("V107_ORIGINAL_ITEM "+JSON.stringify({first:out.map(f=>[f[0],f[1],f[21],f[23],f[29]]),next:next.map(f=>f[1]),sourceEncoding:[encoding(basicBytes),encoding(libBytes)],executionEncoding:"utf8",sourceTranscoded:encoding(basicBytes)!=="utf8"||encoding(libBytes)!=="utf8",controlledClock:true,lockAndUiStub:true,realFileWrite:true,completeItemSubroutine:true,webRuntimeTested:false,human:false}));
 }finally{rmSync(dir,{recursive:true,force:true});}
});
