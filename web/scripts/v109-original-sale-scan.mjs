// V109 independent source oracle; disposable original file, not public Web sale.
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync,writeFileSync,mkdtempSync,mkdirSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {planLegacyMonoItemWriteback} from "../src/legacy-mono-order.mjs";
import {resolveDirectSaleSelection,projectFrozenDirectSaleForms} from "../src/inventory-direct-sale-source.mjs";
const read=p=>new TextDecoder("utf-8",{fatal:true}).decode(readFileSync(new URL("../../"+p,import.meta.url)));
const basic=read("basic.cgi"),lib=read("town_lib.pl");
const itemBegin=basic.indexOf("sub item {"),doBegin=basic.indexOf("sub item_do {",itemBegin),doEnd=basic.indexOf("sub job_change {",doBegin);
assert.ok(itemBegin>=0&&doBegin>itemBegin&&doEnd>doBegin);
const codecBegin=lib.indexOf("sub syouhin_sprit{"),serBegin=lib.indexOf("sub syouhin_temp{",codecBegin),codecEnd=lib.indexOf("\n}",serBegin);
assert.ok(codecBegin>=0&&serBegin>codecBegin&&codecEnd>serBegin);
const codec=lib.slice(codecBegin,codecEnd+2);
const itemSource=basic.slice(itemBegin,doBegin);
const source=basic.slice(itemBegin,doEnd);
// Frozen UTF-8 basic.cgi L2541 has a literal backslash escaping the closing
// quote in the unrelated item USE (not sale) effect branch. Preserve its
// raw compile failure, then only adapt that one byte in a disposable runner.
// No source file is changed; sale output is syntax-adapted source evidence.
const malformed=String.raw`if ($koukahadou eq "万能\"){`;
const corrected='if ($koukahadou eq "万能"){';
assert.equal(source.split(malformed).length,2,"unique frozen L2541 syntax defect");
assert.equal(itemSource.includes(malformed),false);
const configs=["uritobasi_kisei","uritobasi_jyougen","oyatu_kisei","botangata","nijyu_ok"].map(key=>{
 const m=basic.match(new RegExp("^\\$"+key+"\\s*=\\s*[^;]+;","m"));
 assert.ok(m,key);return m[0];
}).join("\n");
const NOW=1700000000;
function row(category,name,marker,{dur=3,unit="回",interval=1,last=0,bought=NOW-120,price=10,effect="無"}={}){
 const f=Array(33).fill("0");
 Object.assign(f,{0:category,1:name,9:effect,17:"30",21:String(dur),22:unit,23:String(interval),26:String(last),29:marker,30:String(bought),31:String(price)});
 return f;
}
function withFile(rows,fn){
 const dir=mkdtempSync(join(tmpdir(),"v109-sale-")),folder=join(dir,"member","v109"),file=join(folder,"mono.cgi");
 try{mkdirSync(folder,{recursive:true});writeFileSync(file,rows.map(f=>f.join("<>")+"<>\n").join(""));return fn(dir,file);}
 finally{rmSync(dir,{recursive:true,force:true});}
}
function invoke(dir,file,{op="item_do",category="A",name="same",at=NOW}={}){
 const runner=join(dir,"runner.pl");
 const q=s=>"'"+s.replaceAll("\\","\\\\").replaceAll("'","\\'")+"'";
 const before=readFileSync(file,"utf8");
 // Full frozen item/item_do bodies and codec; only surrounding UI, account-save/log,
 // BMI and lock hooks stubbed. Real file open/write and original money arithmetic.
 writeFileSync(runner,"BEGIN { *CORE::GLOBAL::time = sub () { "+at+" }; }\n"+
  configs+"\n"+'$k_id="v109"; $money=1000; $taijuu=60; $sintyou=170; $syokuzi_kankaku=0; $last_syokuzi=0; $now_time='+at+';'+
  "\n"+'$in{command}="baikyaku"; $in{syo_hinmoku}='+q(name+"\t"+category)+";\n"+
  'sub error { die join(" ",@_); } sub lock {} sub unlock {} sub header {} sub hooter {} sub byou_hiduke {} sub check_BMI {} sub temp_routin { $saved++; } sub log_kousin { $logged++; }'+"\n"+
  'END { print "\\nV109_RESULT|$money|".(0+$saved)."|".(0+$logged)."\\n"; }'+"\n"+
  codec+"\n"+(op==="item"?itemSource:source)+"\n&"+op+";\n");
 if(op==="item_do"){
  const original=spawnSync("perl",["-c",runner],{cwd:dir,env:{...process.env,LC_ALL:"C"},encoding:"utf8"});
  assert.ifError(original.error);
  assert.notEqual(original.status,0,"frozen source compile must remain red");
  assert.match(original.stderr,/Unrecognized character.*hadou eq/);
  const unmodified=readFileSync(runner,"utf8");
  assert.equal(unmodified.split(malformed).length,2);
  writeFileSync(runner,unmodified.replace(malformed,()=>corrected));
  console.log("V111_SOURCE_SYNTAX_ADAPT "+JSON.stringify({sourceLine:2541,rawCompileStatus:original.status,rawCompileError:original.stderr,removedOneBackslash:true,scope:"disposable USE branch syntax only; sale branch unchanged",rawSourceExecution:false}));
 }
 const run=spawnSync("perl",[runner],{cwd:dir,env:{...process.env,LC_ALL:"C"},encoding:"utf8",maxBuffer:4*1024*1024});
 assert.ifError(run.error);
 const marker=run.stdout.match(/V109_RESULT\|(-?\d+)\|(\d+)\|(\d+)/);
 assert.ok(marker,run.stderr);
 const after=readFileSync(file,"utf8");
 const rows=after.trimEnd().split("\n").filter(Boolean).map(line=>{
  const f=line.split("<>");assert.equal(f.pop(),"");return f;
 });
 return {code:run.status,money:Number(marker[1]),saved:Number(marker[2]),logged:Number(marker[3]),rows,unchanged:before===after,html:run.stdout,error:run.stderr};
}
const markers=r=>r.rows.map(f=>f[29]);
function projection(rows,category="A",name="same"){
 return resolveDirectSaleSelection({name,category,now:NOW,rows:rows.map(f=>({name:f[1],category:f[0],durability:Number(f[21]),unit:f[22],intervalMinutes:Number(f[23]),lastUsedAt:Number(f[26]),purchasedAt:Number(f[30]),unitPrice:Number(f[31])}))});
}
function success(result,delta,remaining){
 assert.equal(result.code,0,result.error);assert.equal(result.money,1000+delta);assert.deepEqual(markers(result),remaining);
 assert.equal(result.saved,1);assert.equal(result.logged,1);
}
test("V109 full original item sort/writeback versus A ordinary-row plan and subsequent raw sale",()=>{
 const rows=[
  row("書籍","book","book"),row("ギフト商品","same","gift-high",{dur:5,price:30}),
  row("日用品","same","first"),row("ギフト商品","same","gift-low",{dur:2,price:7}),
  row("日用品","same","second"),row("ギフト商品","meal","meal",{effect:"食料品"}),
  row("A","expired","expired",{dur:1,unit:"日",bought:NOW-86400}),
  row("A","boundary","boundary",{dur:0,last:NOW-60}),
  row("A","exhausted","exhausted",{dur:0,last:NOW-61})
 ];
 const arows=rows.map((f,i)=>({id:i+1,category:f[0],original_name:f[1],durability_unit:f[22],durability:Number(f[21]),purchased_at:Number(f[30]),raw_fields_json:JSON.stringify(f)}));
 const plan=planLegacyMonoItemWriteback(arows,NOW*1000);
 assert.ok(plan);
 withFile(rows,(dir,file)=>{
  const item=invoke(dir,file,{op:"item"});assert.equal(item.code,0,item.error);
  assert.deepEqual(item.rows.map(f=>[f[29],f[0]]),plan.kept.map(x=>[rows[x.itemId-1][29],x.category]));
  assert.deepEqual(markers(item),["gift-low","gift-high","boundary","first","second","book","meal"]);
  assert.deepEqual(plan.removed.map(x=>rows[x.itemId-1][29]),["expired","exhausted"]);
  const quote=projection(item.rows,"ギフト商品");
  assert.equal(quote.index,0);assert.equal(quote.price,14);
  const sale=invoke(dir,file,{category:"ギフト商品"});
  success(sale,14,["gift-high","boundary","first","second","book","meal"]);
  console.log("V109_SORT_SALE "+JSON.stringify({order:markers(item),removed:plan.removed.map(x=>rows[x.itemId-1][29]),sold:"gift-low",delta:14,after:markers(sale),completeOriginalItem:true,syntaxAdaptedItemDo:true,webPublicSale:false,human:false}));
 });
});
test("V109 complete raw item_do soft purchase-wait scans, hard cooldown blocks, strict exhausted boundary",()=>{
 const scenarios=[
  {name:"soft",rows:[row("A","same","wait",{bought:NOW-59}),row("A","same","ready",{bought:NOW-60,price:12}),row("B","same","other")],delta:36,after:["wait","other"],index:1,waits:[0]},
  {name:"expired",rows:[row("A","same","expired",{dur:0,last:NOW-61}),row("A","same","ready",{price:11})],delta:33,after:[],index:1,waits:[]},
  {name:"equal-boundary",rows:[row("A","same","boundary",{dur:0,last:NOW-60}),row("A","same","ready",{price:11})],delta:0,after:["ready"],index:0,waits:[]},
  {name:"day-cap",rows:[row("A","same","day",{dur:5,unit:"日",bought:NOW-86400,price:30000000})],delta:100000000,after:[],index:0,waits:[]}
 ];
 for(const s of scenarios)withFile(s.rows,(dir,file)=>{
  const quote=projection(s.rows);assert.equal(quote.status,"sold");assert.equal(quote.index,s.index);assert.equal(quote.price,s.delta);assert.deepEqual(quote.waits,s.waits);
  const result=invoke(dir,file);success(result,s.delta,s.after);
  console.log("V109_RAW_SALE "+JSON.stringify({scenario:s.name,delta:s.delta,after:markers(result),index:s.index,waits:s.waits,rawPostOnly:true,syntaxAdaptedItemDo:true,human:false}));
 });
 const hard=[row("A","same","cooling",{last:NOW-59}),row("A","same","ready",{price:99})];
 withFile(hard,(dir,file)=>{
  const quote=projection(hard);assert.equal(quote.status,"item-cooldown");assert.equal(quote.index,0);
  const result=invoke(dir,file);assert.notEqual(result.code,0);assert.match(result.error,/売却は未だ出来ません/);
  assert.equal(result.money,1000);assert.equal(result.saved,0);assert.equal(result.logged,0);assert.equal(result.unchanged,true);
  console.log("V109_RAW_SALE "+JSON.stringify({scenario:"hard",blocked:true,unchanged:true,delta:0,rawPostOnly:true,syntaxAdaptedItemDo:true,human:false}));
 });
});
test("V109 original public item form gate differs from raw name/category POST across same-name categories",()=>{
 const rows=[row("A","same","cooling",{last:NOW-59}),row("B","same","ready",{price:12})];
 withFile(rows,(dir,file)=>{
  const item=invoke(dir,file,{op:"item"});assert.equal(item.code,0,item.error);
  assert.ok(!item.html.includes('value="same\tB" name="syo_hinmoku"'));
  assert.ok(!item.html.includes('value="same\tA" name="syo_hinmoku"'));
  const raw=invoke(dir,file,{category:"B"});success(raw,36,["cooling"]);
  assert.equal(projection(rows,"B").price,36);
  console.log("V109_UI_GATE "+JSON.stringify({nijyuOk:"no",sameNameDifferentCategory:true,originalFormReachable:false,rawPostSold:true,syntaxAdaptedItemDo:true,rawDelta:36,webPublicSaleTested:false,human:false}));
 });
});

test("V113 original per-row duplicate forms and actual ordered POST after full item writeback",()=>{
 const cases=[
  {key:"two-positive",rows:[row("A","same","marker-early",{price:11}),row("A","same","marker-later",{price:99})],forms:[[true,true],[true,true]],sold:"marker-early",delta:33,remaining:["marker-later"]},
  {key:"purchase-wait",rows:[row("A","same","marker-fresh",{bought:NOW-59}),row("A","same","marker-ready",{bought:NOW-60,price:12})],forms:[[true,false],[true,true]],sold:"marker-ready",delta:36,remaining:["marker-fresh"]},
  {key:"hidden-zero-exact-boundary",rows:[row("A","same","marker-zero",{dur:0,last:NOW-60}),row("A","same","marker-visible",{price:11})],forms:[[false,false],[true,true]],sold:"marker-zero",delta:0,remaining:["marker-visible"]},
  {key:"past-boundary-cleanup",rows:[row("A","same","marker-exhausted",{dur:0,last:NOW-61}),row("A","same","marker-survivor",{price:11})],forms:[[true,true]],sold:"marker-survivor",delta:33,remaining:[]}
 ];
 for(const c of cases)withFile(c.rows,(dir,file)=>{
   const view=invoke(dir,file,{op:"item"});assert.equal(view.code,0,view.error);
   const visibleRows=view.html.split('<tr bgcolor=#ccff99 align=center><td nowrap align=left').slice(1);
   // The original includes a row's unique comment in its following detail
   // row. Match that detail, not a duplicated name/category form value.
   const forms=view.rows.map(f=>{
     const parts=visibleRows.filter(p=>p.includes("【 備考 】 "+f[29]));
     assert.equal(parts.length,Number(f[21])>0?1:0,f[29]);
     if(!parts.length)return [false,false];
     const body=parts[0].split("</td>")[0];
     const use=body.includes('value="'+f[1]+"\t"+f[0]+'" name="syo_hinmoku"');
     return [use,use&&body.includes('value="baikyaku" name="command"')];
   });
   assert.deepEqual(forms,c.forms,c.key);
   const quoteRows=view.rows.map(f=>({name:f[1],category:f[0],durability:Number(f[21]),unit:f[22],intervalMinutes:Number(f[23]),lastUsedAt:Number(f[26]),purchasedAt:Number(f[30]),unitPrice:Number(f[31])}));
   const projected=projectFrozenDirectSaleForms({rows:quoteRows,now:NOW,mealCooldownUntil:NOW}).map(f=>[f.useForm,f.saleForm]);
   assert.deepEqual(projected,forms,c.key);
   assert.ok(forms.some(f=>f[1]),"at least one legitimate original sale form");
   const selection=projection(view.rows);
   assert.equal(selection.status,"sold");assert.equal(view.rows[selection.index][29],c.sold);
   assert.equal(selection.price,c.delta);
   const raw=invoke(dir,file,{category:"A",name:"same"});
   success(raw,c.delta,c.remaining);
   console.log("V113_DUPLICATE_FORM_POST "+JSON.stringify({case:c.key,before:markers(view),forms,postedName:"same",postedCategory:"A",selected:c.sold,delta:c.delta,remaining:markers(raw),selectedFormVisible:forms[selection.index][1],identicalNameCategoryPost:true,completeOriginalItem:true,syntaxAdaptedItemDo:true,webPublicSale:false,human:false}));
 });
});
