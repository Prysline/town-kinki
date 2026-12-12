import test from "node:test";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
const root=process.env.TOWN_TARGET_WEB;
assert.ok(root);
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const stats=Object.fromEntries("kokugo suugaku rika syakai eigo ongaku bijutu looks tairyoku kenkou speed power wanryoku kyakuryoku love unique etti".split(" ").map(k=>[k,20]));
async function start(mode,dir){
  const child=spawn(process.execPath,["src/server.mjs"],{cwd:root,env:{...process.env,HOST:"127.0.0.1",PORT:"0",GAME_MODE:mode,DATA_DIR:dir}});
  let output="",errors="";
  child.stdout.on("data",x=>output+=x);child.stderr.on("data",x=>errors+=x);
  for(let i=0;i<120;i++){
    if(child.exitCode!==null)break;
    const url=output.match(/^TOWN Web \[(?:solo|multi)\] (http:\/\/127\.0\.0\.1:[1-9]\d*)\r?\n/m)?.[1];
    if(url)try{if((await fetch(url+"/api/state",{signal:AbortSignal.timeout(500)})).ok)return {child,url};}catch{}
    await pause(100);
  }
  child.kill();throw Error(output+errors);
}
async function stop(s){if(s&&s.child.exitCode===null&&s.child.signalCode===null){const p=once(s.child,"exit");s.child.kill();await p;}}
async function req(s,path,body,cookie){
  const r=await fetch(s.url+"/api/"+path,{method:body===undefined?"GET":"POST",headers:{...(body===undefined?{}:{"Content-Type":"application/json"}),...(cookie?{Cookie:cookie}:{})},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
  return {status:r.status,data:await r.json(),cookie:r.headers.get("set-cookie")?.split(";")[0]};
}
async function ok(s,path,body,cookie){const r=await req(s,path,body,cookie);assert.equal(r.status,200,path+" "+JSON.stringify(r.data));return r.data;}



const {pathToFileURL}=await import("node:url");
const {readFileSync}=await import("node:fs");
const {parseLegacyRetailCatalog}=await import(pathToFileURL(join(root,"src/retail.mjs")).href);
const {decodeLegacyText}=await import(pathToFileURL(join(root,"src/engine.mjs")).href);
const catalog=parseLegacyRetailCatalog(decodeLegacyText(readFileSync(join(root,"../dat_dir/syouhin.cgi"))));
const paper=catalog.find(x=>x.name==="油取り紙");
assert.ok(paper);assert.equal(paper.durabilityUnit,"回");
const sale="inventory/direct-sale",dual=sale+"/confirmed-target";
function dbRun(dir,fn){const db=new DatabaseSync(join(dir,"solo.sqlite"));try{db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000");return fn(db);}finally{db.close();}}
const tables=["characters","legacy_inventory_items","legacy_item_usage","legacy_mono_order","legacy_inventory_identity","retail_purchases","retail_stock","bank_accounts","bank_tax_state","bank_tax_assessments","bank_ledger","inventory_direct_sales","inventory_direct_sale_forms","sqlite_sequence"];
const snap=dir=>dbRun(dir,db=>Object.fromEntries(tables.map(t=>[t,db.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()])));
const cash=(x,id)=>x.characters.find(c=>c.user_id===id).money;
async function deny(s,path,body,pattern){const r=await req(s,path,body);assert.equal(r.status,400,JSON.stringify(r.data));if(pattern)assert.match(r.data.error,pattern);}
async function purchase(s,dir,tag){
  await ok(s,"character",{name:"出售核證"+tag,gender:"other",stats});
  await ok(s,"map/tile",{row:0,column:0,symbol:"デパ"});
  const day=await ok(s,"state");
  dbRun(dir,db=>{
    const uid=db.prepare("SELECT id FROM users WHERE username='__local_player__'").get().id;
    db.prepare("UPDATE characters SET money=20000000 WHERE user_id=?").run(uid);
    // Fixed original catalog stock, not a fabricated purchase or RNG outcome.
    const chosen=[paper,...catalog.filter(x=>x.sku!==paper.sku)].slice(0,110);
    assert.ok(db.prepare("SELECT day FROM retail_day WHERE id=1").get());
    db.exec("DELETE FROM retail_stock");
    const put=db.prepare("INSERT INTO retail_stock(shop,sku,position,remaining) VALUES(?,?,?,?)");
    for(const shop of ["depart1","depart2"])for(const [i,item] of chosen.entries())put.run(shop,item.sku,i,item.originalStock);
  });
  const bought=await ok(s,"retail/buy",{shop:"depart1",sku:paper.sku,requestId:"v162_buy_"+tag,quantity:1,payment:"cash"});
  const held=dbRun(dir,db=>db.prepare("SELECT * FROM legacy_inventory_items WHERE source_line=?").get(bought.retailResult.sourceLine));
  assert.ok(held);assert.equal(held.original_name,paper.name);assert.equal(held.original_id,"__web_retail__");
  const f=JSON.parse(held.raw_fields_json);assert.equal(f.length,33);assert.ok(Number(f[31])>0);
  return {held,f,day};
}
test("V162 ordinary positive real HTTP retail purchase, quote, atomic rollback and restart replay",{timeout:120000},async()=>{
 const dir=mkdtempSync(join(tmpdir(),"town-v162-positive-"));let s;
 try{
  s=await start("solo",dir);
  const {held,f}=await purchase(s,dir,"positive");
  const args={itemId:held.id,sourceLine:held.source_line,name:held.original_name,category:held.category,requestId:"v162_sale_positive"};
  const early=snap(dir);assert.deepEqual((await ok(s,sale)).items,[]);
  await deny(s,sale,args,/form-blocked|waiting/);assert.deepEqual(snap(dir),early);
  const clock=await ok(s,"solo/time/advance",{preset:"5m"});assert.equal(clock.gameTimeOffsetMs,300000);
  const amount=Number(f[31])*held.durability;assert.ok(Number.isSafeInteger(amount)&&amount>0);
  const before=snap(dir);
  assert.deepEqual((await ok(s,sale)).items,[{itemId:held.id,sourceLine:held.source_line,name:held.original_name,category:held.category,amount}]);
  assert.deepEqual((await ok(s,dual)).items,[]);assert.deepEqual(snap(dir),before);
  await deny(s,sale,{...args,amount:0});assert.deepEqual(snap(dir),before);
  dbRun(dir,db=>db.exec("CREATE TRIGGER v162_sale_fault BEFORE INSERT ON inventory_direct_sales BEGIN SELECT RAISE(ABORT,'v162-sale-receipt-fault'); END"));
  await deny(s,sale,args,/v162-sale-receipt-fault/);assert.deepEqual(snap(dir),before);
  dbRun(dir,db=>db.exec("DROP TRIGGER v162_sale_fault"));
  const sold=await ok(s,sale,args);assert.deepEqual(sold.inventoryDirectSaleResult,{itemId:held.id,sourceLine:held.source_line,name:held.original_name,category:held.category,amount,replayed:false});
  const committed=snap(dir);assert.equal(cash(committed,held.user_id),cash(before,held.user_id)+amount);assert.equal(committed.legacy_inventory_items.length,0);assert.equal(committed.legacy_mono_order.length,0);assert.equal(committed.inventory_direct_sales.length,1);assert.equal(committed.inventory_direct_sale_forms.length,0);assert.deepEqual(committed.retail_stock,before.retail_stock);
  await stop(s);s=null;s=await start("solo",dir);
  assert.deepEqual((await ok(s,sale,args)).inventoryDirectSaleResult,{...sold.inventoryDirectSaleResult,replayed:true});
  assert.deepEqual(snap(dir),committed);assert.deepEqual(dbRun(dir,db=>db.prepare("PRAGMA foreign_key_check").all()),[]);
  console.log("V162_POSITIVE "+JSON.stringify({name:held.original_name,amount,lateReceiptRollback:true,paidPurchase:true,stockUnchangedBySale:true,replayAfterRestart:true,controlledStock:true,controlledFunds:true,actualHTTP:true,human:false}));
 }finally{await stop(s);rmSync(dir,{recursive:true,force:true});}
});
test("V162 explicit two-identity real HTTP zero sale at original second boundary",{timeout:120000},async()=>{
 const dir=mkdtempSync(join(tmpdir(),"town-v162-dual-"));let s;
 try{
  s=await start("solo",dir);const {held,f}=await purchase(s,dir,"dual");
  const clock=await ok(s,"solo/time/advance",{preset:"5m"});
  const offset=clock.gameTimeOffsetMs;assert.equal(offset,300000);
  const visible=dbRun(dir,db=>{
    // Same-name duplicate is deliberately controlled, not a repeat-purchase claim.
    const line=held.source_line+100;
    db.prepare("INSERT INTO legacy_inventory_items(user_id,original_id,source_line,category,original_name,effect,durability,durability_unit,purchased_at,last_used_at,raw_fields_json) VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(held.user_id,held.original_id,line,held.category,held.original_name,held.effect,held.durability,held.durability_unit,held.purchased_at,held.last_used_at,held.raw_fields_json);
    return db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=? AND source_line=?").get(held.user_id,line);
  });
  const interval=Number(f[23])*60000;assert.ok(Number.isSafeInteger(interval)&&interval>=0);
  const deadline=Math.floor((Date.now()+offset)/1000)*1000+3000;
  dbRun(dir,db=>db.prepare("INSERT INTO legacy_item_usage(user_id,source_line,remaining,last_used_at_ms) VALUES(?,?,0,?)").run(held.user_id,held.source_line,deadline-interval));
  const args={itemId:visible.id,sourceLine:visible.source_line,name:visible.original_name,category:visible.category,targetItemId:held.id,targetSourceLine:held.source_line,requestId:"v162_sale_dual",confirm:true};
  const before=snap(dir);
  const early=await ok(s,dual);assert.ok(Date.now()+offset<deadline,"early boundary witness missed");assert.deepEqual(early.items,[]);
  await deny(s,dual,{...args,confirm:false});assert.deepEqual(snap(dir),before);
  // Trusted server game clock advances naturally; one precommitted boundary,
  // no retries, clock overrides or outcome-dependent world selection.
  await pause(Math.max(0,deadline+30-(Date.now()+offset)));
  const readAt=Date.now()+offset;
  assert.equal(Math.floor(readAt/1000),deadline/1000,"HTTP boundary witness missed before query");
  const q=await ok(s,dual);
  assert.deepEqual(q.items,[{itemId:visible.id,sourceLine:visible.source_line,name:visible.original_name,category:visible.category,targetItemId:held.id,targetSourceLine:held.source_line,amount:0}]);
  assert.deepEqual(snap(dir),before);
  const result=await ok(s,dual,args);
  assert.deepEqual(result.inventoryDirectSaleResult,{itemId:held.id,sourceLine:held.source_line,name:held.original_name,category:held.category,amount:0,replayed:false,form:{itemId:visible.id,sourceLine:visible.source_line}});
  const committed=snap(dir),receipt=committed.inventory_direct_sales[0];assert.equal(Math.floor(receipt.created_at/1000),deadline/1000,"actual trusted receipt second");
  assert.equal(cash(committed,held.user_id),cash(before,held.user_id));assert.deepEqual(committed.legacy_inventory_items.map(x=>x.id),[visible.id]);assert.equal(committed.inventory_direct_sale_forms.length,1);
  assert.equal(committed.inventory_direct_sale_forms[0].form_item_id,visible.id);assert.equal(receipt.item_id,held.id);assert.equal(receipt.amount,0);
  await stop(s);s=null;s=await start("solo",dir);
  assert.deepEqual((await ok(s,dual,args)).inventoryDirectSaleResult,{...result.inventoryDirectSaleResult,replayed:true});
  assert.deepEqual(snap(dir),committed);assert.deepEqual(dbRun(dir,db=>db.prepare("PRAGMA foreign_key_check").all()),[]);
  console.log("V162_DUAL "+JSON.stringify({amount:0,visiblePreserved:true,hiddenRemoved:true,distinctReceipt:true,deadline,readAt,receiptAt:receipt.created_at,replayAfterRestart:true,controlledDuplicate:true,controlledUsage:true,controlledStock:true,actualHTTP:true,human:false}));
 }finally{await stop(s);rmSync(dir,{recursive:true,force:true});}
});
