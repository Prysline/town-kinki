// V110 independent original item oracle, reusing V109 harness. Not public sale.
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync,writeFileSync,mkdtempSync,mkdirSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {planLegacyMonoItemWriteback} from "../src/legacy-mono-order.mjs";
import {resolveDirectSaleSelection} from "../src/inventory-direct-sale-source.mjs";
const read=p=>new TextDecoder("utf-8",{fatal:true}).decode(readFileSync(new URL("../../"+p,import.meta.url)));
const basic=read("basic.cgi"),lib=read("town_lib.pl");
const itemBegin=basic.indexOf("sub item {"),doBegin=basic.indexOf("sub item_do {",itemBegin),doEnd=basic.indexOf("sub job_change {",doBegin);
assert.ok(itemBegin>=0&&doBegin>itemBegin&&doEnd>doBegin);
const codecBegin=lib.indexOf("sub syouhin_sprit{"),serBegin=lib.indexOf("sub syouhin_temp{",codecBegin),codecEnd=lib.indexOf("\n}",serBegin);
assert.ok(codecBegin>=0&&serBegin>codecBegin&&codecEnd>serBegin);
const codec=lib.slice(codecBegin,codecEnd+2);
// V112: this oracle exercises complete item only, never item_do.
// V109/V111 separately preserve the frozen item_do compile failure.
const source=basic.slice(itemBegin,doBegin);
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
function invoke(dir,file,{op="item",category="A",name="same",at=NOW}={}){
 assert.equal(op,"item","equipment/gift oracle is item-only");
 const runner=join(dir,"runner.pl");
 const q=s=>"'"+s.replaceAll("\\","\\\\").replaceAll("'","\\'")+"'";
 const before=readFileSync(file,"utf8");
 // Full frozen item body and codec; only surrounding UI, account-save/log,
 // BMI and lock hooks stubbed. Real file open/write and original money arithmetic.
 writeFileSync(runner,"BEGIN { *CORE::GLOBAL::time = sub () { "+at+" }; }\n"+
  configs+"\n"+'$k_id="v109"; $money=1000; $taijuu=60; $sintyou=170; $syokuzi_kankaku=0; $last_syokuzi=0; $now_time='+at+';'+
  "\n"+'$in{command}="baikyaku"; $in{syo_hinmoku}='+q(name+"\t"+category)+";\n"+
  'sub error { die join(" ",@_); } sub lock {} sub unlock {} sub header {} sub hooter {} sub byou_hiduke {} sub check_BMI {} sub temp_routin { $saved++; } sub log_kousin { $logged++; }'+"\n"+
  'END { print "\\nV109_RESULT|$money|".(0+$saved)."|".(0+$logged)."\\n"; }'+"\n"+
  codec+"\n"+source+"\n&"+op+";\n");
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

import {DatabaseSync} from "node:sqlite";
import {decodeLegacyText,STAT_KEYS} from "../src/engine.mjs";
import {parseLegacyRetailCatalog} from "../src/retail.mjs";
import {initLegacyItemUseTables,listLegacyItemActions} from "../src/legacy-item-use.mjs";
import {initGiftTables,convertToGift,sendGift} from "../src/gift-shop.mjs";
import {persistLegacyMonoGiftClassificationAndSort,readLegacyMonoOrder,persistLegacyMonoSortOnly} from "../src/legacy-mono-order.mjs";
import {inventorySlotUsage} from "../src/inventory-life.mjs";
const GIFT_NOW=Date.parse("2026-11-21T09:00:00Z");
const catalog=parseLegacyRetailCatalog(decodeLegacyText(
  readFileSync(new URL("../../dat_dir/syouhin.cgi",import.meta.url))
));
const originalBasic=decodeLegacyText(
  readFileSync(new URL("../../basic.cgi",import.meta.url))
);
const originalGift=decodeLegacyText(
  readFileSync(new URL("../../gifutoya.cgi",import.meta.url))
);
const originalSend=decodeLegacyText(
  readFileSync(new URL("../../command.pl",import.meta.url))
);
const stats=()=>Object.fromEntries(STAT_KEYS.map(k=>[k,20]));
function fixture(){
  const db=new DatabaseSync(":memory:");
  db.exec([
    "PRAGMA foreign_keys=ON;",
    "CREATE TABLE users(id INTEGER PRIMARY KEY);",
    "CREATE TABLE characters(user_id INTEGER PRIMARY KEY REFERENCES users(id),",
    "name TEXT NOT NULL UNIQUE,town_id INTEGER NOT NULL,money INTEGER NOT NULL,",
    "bank INTEGER NOT NULL,stats_json TEXT NOT NULL,body_energy INTEGER NOT NULL,",
    "brain_energy INTEGER NOT NULL,recovered_at INTEGER NOT NULL,",
    "health_index INTEGER NOT NULL,weight REAL NOT NULL,height INTEGER NOT NULL,",
    "bmi REAL NOT NULL,last_meal_at INTEGER NOT NULL);",
    "INSERT INTO users(id) VALUES(1),(2);"
  ].join(" "));
  const add=db.prepare([
    "INSERT INTO characters(user_id,name,town_id,money,bank,stats_json,",
    "body_energy,brain_energy,recovered_at,health_index,weight,height,bmi,last_meal_at)",
    "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)"
  ].join(" "));
  for(const [id,name] of [[1,"甲"],[2,"乙"]])
    add.run(id,name,0,400000,0,JSON.stringify(stats()),25,35,GIFT_NOW,-13,60,165,22,0);
  initLegacyItemUseTables(db);
  initGiftTables(db);
  return db;
}
function seed(db,name,sourceLine,{category}={}){
  const item=catalog.find(x=>x.name===name);
  assert.ok(item,"原版產品應存在："+name);
  const fields=[...item.rawFields];
  fields[0]=category??item.category;
  fields[30]=String(Math.floor(GIFT_NOW/1000));
  db.prepare([
    "INSERT INTO legacy_inventory_items(user_id,original_id,source_line,category,",
    "original_name,effect,durability,durability_unit,purchased_at,last_used_at,raw_fields_json)",
    "VALUES(1,'__web_retail__',?,?,?,?,?,?,?,?,?)"
  ].join(" ")).run(sourceLine,fields[0],fields[1],fields[9],
    Number(fields[21]),fields[22],Number(fields[30]),0,JSON.stringify(fields));
  return fields;
}
function dbRow(db,userId,line){
  return db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=? AND source_line=?")
    .get(userId,line);
}
function actions(db,time=GIFT_NOW){
  const c=db.prepare("SELECT * FROM characters WHERE user_id=2").get();
  return listLegacyItemActions(db,2,{
    bodyEnergy:c.body_energy,brainEnergy:c.brain_energy,
    lastMealAt:c.last_meal_at
  },time);
}
function convertedAndSent(db,sourceLine,tag){
  const gift=convertToGift(db,1,{
    sourceLine,quantity:0,requestId:"convert_food_"+tag,
    now:GIFT_NOW,hasBuilding:()=>true
  });
  assert.equal(dbRow(db,1,gift.giftSourceLine).category,"ギフト");
  const sent=sendGift(db,1,{
    sourceLine:gift.giftSourceLine,quantity:gift.moved,
    recipientName:"乙",requestId:"send_food_"+tag,now:GIFT_NOW
  });
  return sent.giftSourceLine;
}

test("V110 frozen item retains original seven-field equipment bytes, prepends in reverse, and excludes ordinary forms",()=>{
 const catalog=read("dat_dir/soubi.cgi").trimEnd().split(/\r?\n/).slice(1).map(x=>x.split("<>"));
 const equip=["武器","防具","魔法","御守"].map(cat=>{
   const f=catalog.find(x=>x[0]===cat);assert.ok(f,cat);
   // hanbai.cgi::buy L118 uses catalog category/name/power/hit/count, level=1, exp=0.
   return [f[0],f[1],f[2],f[3],f[5],"1","0"];
 });
 const ordinary=[row("日用品","ordinary","ordinary"),row("ギフト商品","gift","gift",{dur:2})];
 const input=[equip[0],ordinary[0],equip[1],equip[2],ordinary[1],equip[3]];
 withFile(input,(dir,file)=>{
   const first=invoke(dir,file,{op:"item"});assert.equal(first.code,0,first.error);
   assert.deepEqual(first.rows,[...equip].reverse().concat([ordinary[1],ordinary[0]]));
   assert.deepEqual(first.rows.map(f=>f.length),[7,7,7,7,33,33]);
   for(const f of equip)assert.ok(!first.html.includes('value="'+f[1]+"\t"+f[0]+'" name="syo_hinmoku"'));
   const second=invoke(dir,file,{op:"item"});assert.equal(second.code,0,second.error);
   assert.deepEqual(second.rows,equip.concat([ordinary[1],ordinary[0]]));
   assert.equal(planLegacyMonoItemWriteback(input.map((f,i)=>({id:i+1,category:f[0],original_name:f[1],durability_unit:f[22],durability:Number(f[21]),purchased_at:Number(f[30]),raw_fields_json:JSON.stringify(f)})),NOW*1000),null);
   console.log("V110_EQUIPMENT "+JSON.stringify({first:first.rows.map(f=>[f[0],f[1],f.length]),second:second.rows.map(f=>[f[0],f[1],f.length]),ordinaryPlannerRefusesMixed:true,human:false}));
 });
});
test("V110 A13.57 actual gift transaction classification and order versus full frozen item writeback",()=>{
 const db=fixture();
 try{
   seed(db,"牛丼弁当",1000001);seed(db,"チヂミ",1000002);seed(db,"特級幻バーガー",1000003);
   const lines=[convertedAndSent(db,1000001,"v110_bento"),convertedAndSent(db,1000002,"v110_chijimi"),convertedAndSent(db,1000003,"v110_burger")];
   const originals=lines.map(line=>dbRow(db,2,line));const ids=originals.map(x=>x.id);
   const raw=originals.map(x=>JSON.parse(x.raw_fields_json));
   assert.ok(raw.every(f=>f.length===33&&f[0]==="ギフト商品"));
   assert.deepEqual(readLegacyMonoOrder(db,2),ids);
   const giftHistory=db.prepare("SELECT * FROM gift_events ORDER BY id").all();
   const sender=db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=1 ORDER BY id").all();
   withFile(raw,(dir,file)=>{
     const original=invoke(dir,file,{op:"item",at:GIFT_NOW/1000});
     assert.equal(original.code,0,original.error);
     const expected=original.rows.map(f=>[f[1],f[0]]);
     assert.deepEqual(expected,[[raw[2][1],"ファーストフード"],[raw[0][1],"食料品"],[raw[1][1],"食料品"]]);
     assert.equal(persistLegacyMonoSortOnly(db,2,GIFT_NOW),null);
     db.exec("BEGIN IMMEDIATE");
     assert.deepEqual(persistLegacyMonoGiftClassificationAndSort(db,2,GIFT_NOW),[ids[2],ids[0],ids[1]]);
     db.exec("ROLLBACK");
     assert.deepEqual(lines.map(line=>dbRow(db,2,line)),originals);
     assert.deepEqual(readLegacyMonoOrder(db,2),ids);
     const sorted=persistLegacyMonoGiftClassificationAndSort(db,2,GIFT_NOW);
     const actual=sorted.map(id=>db.prepare("SELECT * FROM legacy_inventory_items WHERE id=? AND user_id=2").get(id));
     assert.deepEqual(actual.map(x=>[x.original_name,x.category]),expected);
     for(const x of actual){
       const old=originals.find(o=>o.id===x.id);const f=JSON.parse(old.raw_fields_json);f[0]=x.category;
       // node:sqlite returns null-prototype records. Compare every own field
       // with the original record and the two explicitly expected column changes.
       assert.equal(Object.getPrototypeOf(x),Object.getPrototypeOf(old));
       assert.deepEqual({...x},{...old,category:x.category,raw_fields_json:JSON.stringify(f)});
       assert.equal(actions(db).find(y=>y.sourceLine===x.source_line).food,true);
     }
     assert.deepEqual(persistLegacyMonoGiftClassificationAndSort(db,2,GIFT_NOW),sorted);
     assert.equal(inventorySlotUsage(db,2,GIFT_NOW).receivedGift.used,0);
     assert.equal(inventorySlotUsage(db,2,GIFT_NOW).general.used,3);
     assert.deepEqual(db.prepare("SELECT * FROM gift_events ORDER BY id").all(),giftHistory);
     assert.deepEqual(db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=1 ORDER BY id").all(),sender);
     console.log("V110_GIFT "+JSON.stringify({original:expected,web:actual.map(x=>[x.original_name,x.category]),originalOnlyFieldChanges:original.rows.map(f=>{const before=raw.find(x=>x[1]===f[1]);return f.map((v,i)=>v!==before[i]?i:null).filter(i=>i!==null);}),webOnlyF0:true,rollback:true,publicHttp:false,human:false}));
   });
 }finally{db.close();}
});
