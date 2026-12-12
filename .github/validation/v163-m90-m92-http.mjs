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
const {storeTownMap}=await import(pathToFileURL(join(root,"src/town-storage.mjs")).href);
const {parseWholesaleCatalog}=await import(pathToFileURL(join(root,"src/wholesale.mjs")).href);
const {decodeLegacyText}=await import(pathToFileURL(join(root,"src/engine.mjs")).href);
const catalog=parseWholesaleCatalog(decodeLegacyText(readFileSync(join(root,"../dat_dir/syouhin.cgi"))));
const item=catalog.find(x=>x.name==="油取り紙");assert.ok(item);
function dbRun(dir,fn){const db=new DatabaseSync(join(dir,"multi.sqlite"));try{db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000");return fn(db);}finally{db.close();}}
const table=(dir,t)=>dbRun(dir,db=>db.prepare("SELECT * FROM "+t+" ORDER BY rowid").all());
async function account(s,i){const r=await req(s,"register",{username:"v163test_"+i,password:"isolated-v163-"+i});assert.equal(r.status,200);await ok(s,"character",{name:"驗證商住"+i,gender:"other",stats},r.cookie);return r.cookie;}
async function err(s,path,data,cookie,status,pattern){const r=await req(s,path,data,cookie);assert.equal(r.status,status,JSON.stringify(r.data));assert.match(r.data.error,pattern);return r.data;}
test("V163 M90 actual HTTP method Origin body auth and SQLite precedence",{timeout:120000},async()=>{
 const dir=mkdtempSync(join(tmpdir(),"town-v163-http-"));let s;
 try{
  s=await start("multi",dir);
  async function raw(path,method,headers,body,status,error){
   const r=await fetch(s.url+"/api/"+path,{method,headers,body,signal:AbortSignal.timeout(10000)});
   assert.equal(r.status,status);assert.equal(r.headers.get("content-type"),"application/json; charset=utf-8");assert.equal(r.headers.get("cache-control"),"no-store");assert.equal(r.headers.get("x-content-type-options"),"nosniff");assert.deepEqual(await r.json(),{error});
  }
  const json={"Content-Type":"application/json"};
  await raw("unknown","PUT",{Origin:"https://foreign.invalid"},"{",404,"找不到指定的功能");
  await raw("unknown","POST",{Origin:"https://foreign.invalid"},"{",403,"不允許跨來源操作");
  await raw("unknown","POST",{Origin:"malformed"},"{",403,"不允許跨來源操作");
  await raw("unknown","POST",{"Content-Type":"text/plain"},"{",415,"只接受 JSON 請求");
  await raw("unknown","POST",json,"{",400,"無效的 JSON 格式");
  await raw("unknown","POST",json,"[]",400,"請提供 JSON 物件");
  await raw("unknown","POST",json,JSON.stringify({a:"x".repeat(17000)}),413,"資料超出長度限制");
  await raw("unknown","POST",{...json,Origin:s.url},"{}",401,"請先登入");
  await raw("unknown","POST",{...json,Origin:s.url.replace("http:","https:")},"{}",401,"請先登入");
  assert.equal(table(dir,"users").length,0);
  const a=await account(s,1);const users=table(dir,"users");
  await raw("unknown","POST",{...json,Cookie:a},"{}",404,"找不到指定的功能");
  await raw("register","POST",json,JSON.stringify({username:"v163test_1",password:"isolated-v163-1"}),409,"帳號已被使用");
  dbRun(dir,db=>db.exec("CREATE TRIGGER v163_sqlite_fault BEFORE INSERT ON users BEGIN SELECT RAISE(ABORT,'v163-controlled-sqlite-fault'); END"));
  await raw("register","POST",json,JSON.stringify({username:"v163fault",password:"isolated-v163-fault"}),409,"資料已存在，請更換名稱");
  assert.deepEqual(table(dir,"users"),users);dbRun(dir,db=>db.exec("DROP TRIGGER v163_sqlite_fault"));
  console.log("V163_DISPATCH "+JSON.stringify({cases:12,methodBeforeOrigin:true,originBeforeBody:true,bodyBeforeAuth:true,sameHostOtherScheme:true,sqlite409:true,noNewUserOnFault:true,actualHTTP:true,human:false}));
 }finally{await stop(s);rmSync(dir,{recursive:true,force:true});}
});
test("V163 M91 M92 actual dual-account commerce and ordinary housing lifecycle",{timeout:120000},async()=>{
 const dir=mkdtempSync(join(tmpdir(),"town-v163-commerce-"));let s;
 try{
  s=await start("multi",dir);const a=await account(s,1),b=await account(s,2);
  const [owner,buyer]=table(dir,"characters");const u=owner.user_id,v=buyer.user_id;assert.equal(owner.town_id,0);assert.equal(buyer.town_id,0);
  const town=3; // Fixed original town with 5,000,000 land price; no random world selection.
  const tiles=Array(192).fill("");tiles[0]="空地2";tiles[1]="空地3";tiles[2]="問屋";tiles[3]="銀行";
  const setMap=(t,where=town)=>dbRun(dir,db=>storeTownMap(db,where,{tiles:t},"web-edited"));
  // Controlled location, funds and map, ordinary HTTP actions from this point.
  dbRun(dir,db=>{db.prepare("UPDATE characters SET money=20000000").run();});setMap(tiles,0);
  const bal=id=>{const c=table(dir,"characters").find(x=>x.user_id===id);return {money:c.money,bank:c.bank};};
  const map=()=>JSON.parse(table(dir,"town_maps").find(x=>x.town_id===town).tiles_json);
  const deposit=await ok(s,"bank",{action:"deposit",amount:10000000},a);
  assert.equal(deposit.bankResult.bank,10000000);assert.equal(bal(u).bank,10000000);
  // Preserve the old red as an explicit negative: town 0 costs 51,500,000.
  const tooDear=bal(u),priorMap=table(dir,"town_maps"),priorEvents=table(dir,"house_events");
  await err(s,"house/build",{row:0,column:0,image:"house/kamakura.gif",interiorRank:3,payment:"bank"},a,400,/銀行存款不足以支付建造費/);
  assert.deepEqual(bal(u),tooDear);assert.deepEqual(table(dir,"town_maps"),priorMap);assert.deepEqual(table(dir,"house_events"),priorEvents);assert.equal(table(dir,"houses").length,0);
  dbRun(dir,db=>db.prepare("UPDATE characters SET town_id=?").run(town));setMap(tiles);
  const before=bal(u),otherBefore=bal(v);assert.equal(before.bank,10000000);
  const built=await ok(s,"house/build",{row:0,column:0,image:"house/kamakura.gif",interiorRank:3,payment:"bank",userId:v,price:1},a);
  const id=built.houseResult.houseId;assert.equal(built.houseResult.quote.total,6500000);assert.equal(bal(u).bank,before.bank-6500000);assert.deepEqual(bal(v),otherBefore);assert.equal(map()[0],"webhouse_"+id+"=空地2");
  await err(s,"house/build",{row:0,column:0,image:"house/kamakura.gif",interiorRank:3,payment:"cash"},b,400,/不是可建造/);
  await err(s,"house/rename",{houseId:id,name:"跨帳"},b,400,/找不到你擁有/);
  await err(s,"house/sell",{houseId:id},b,400,/找不到你擁有/);
  await ok(s,"house/rename",{houseId:id,name:" 商店驗證住宅 "},a);assert.equal(table(dir,"houses")[0].name,"商店驗證住宅");
  await ok(s,"house/room/config",{houseId:id,slots:[{type:"1",title:"對外商店",url:""}]},a);
  const cfg=await ok(s,"shop/config",{houseId:id,category:item.category,title:"原版商店"},a);assert.equal(cfg.wholesaleResult.title,"原版商店");
  // Keep exact existing daily shelf cardinality, use only catalog entries.
  await ok(s,"state",undefined,a);
  dbRun(dir,db=>{const n=db.prepare("SELECT COUNT(*) AS n FROM wholesale_stock").get().n;assert.ok(n>0);const chosen=[item,...catalog.filter(x=>x.sku!==item.sku)].slice(0,n);db.exec("DELETE FROM wholesale_stock");const put=db.prepare("INSERT INTO wholesale_stock(sku,position,remaining) VALUES(?,?,?)");for(const [i,x] of chosen.entries())put.run(x.sku,i,x.stock);});
  const shelf=()=>table(dir,"wholesale_stock").find(x=>x.sku===item.sku).remaining;
  const stock=()=>table(dir,"player_shop_stock").find(x=>x.house_id===id&&x.sku===item.sku)?.quantity??0;
  const args={houseId:id,sku:item.sku};let savedMap=map();const noWh=[...savedMap];noWh[2]="";setMap(noWh);
  const initial=shelf(),bank=bal(u).bank;
  await err(s,"wholesale/buy",{...args,quantity:3,requestId:"v163_denied"},a,400,/沒有原版問屋/);
  assert.equal(shelf(),initial);assert.equal(bal(u).bank,bank);assert.equal(stock(),0);assert.equal(table(dir,"wholesale_transactions").length,0);
  setMap(savedMap);
  const wholesale=await ok(s,"wholesale/buy",{...args,quantity:3,requestId:"v163_stock"},a);
  assert.equal(wholesale.wholesaleResult.amount,-item.basePrice*3);assert.equal(stock(),3);assert.equal(shelf(),initial-3);assert.equal(bal(u).bank,bank-item.basePrice*3);
  await err(s,"shop/price",{...args,price:item.basePrice},b,400,/店主/);
  const priced=await ok(s,"shop/price",{...args,price:item.basePrice},a);assert.equal(priced.playerStoreResult.price,item.basePrice);
  const visit=await ok(s,"shop/visit?houseId="+id,undefined,b);assert.equal(visit.items[0].price,item.basePrice);
  const sale={...args,quantity:2,payment:"cash",requestId:"v163_buyer"},buyerCash=bal(v).money,sellerBank=bal(u).bank;
  const sold=await ok(s,"shop/buy",sale,b),result=sold.playerStoreResult;
  assert.equal(result.paid,item.basePrice*2);assert.equal(result.cashback,0);assert.equal(bal(v).money,buyerCash-result.paid);assert.equal(bal(u).bank,sellerBank+result.paid);assert.equal(stock(),1);
  assert.equal((await ok(s,"shop/buy",sale,b)).playerStoreResult.replayed,true);assert.equal(table(dir,"player_shop_sales").length,1);assert.equal(stock(),1);
  await err(s,"shop/buy",{...sale,quantity:1},b,400,/購物識別碼/);
  await err(s,"shop/config",{houseId:id,category:"書籍",title:"改類",confirmClear:"true"},a,400,/明確確認/);assert.equal(stock(),1);
  setMap(noWh);const prior=bal(u).bank;
  const returned=await ok(s,"wholesale/return",{...args,requestId:"v163_return"},a);assert.equal(returned.wholesaleResult.returned,1);assert.equal(returned.wholesaleResult.amount,Math.floor(item.basePrice*.75));assert.equal(bal(u).bank,prior+returned.wholesaleResult.amount);assert.equal(stock(),0);assert.equal(shelf(),initial-3);
  assert.equal((await ok(s,"wholesale/return",{...args,requestId:"v163_return"},a)).wholesaleResult.replayed,true);
  await stop(s);s=null;s=await start("multi",dir);
  assert.equal((await ok(s,"shop/buy",sale,b)).playerStoreResult.replayed,true);
  assert.equal(table(dir,"player_shop_sales").length,1);assert.equal(table(dir,"wholesale_transactions").length,2);
  const preSell=bal(u),badMap=map();badMap[0]="42_1=空地";setMap(badMap);
  await err(s,"house/sell",{houseId:id},a,400,/資料不一致/);assert.deepEqual(bal(u),preSell);assert.equal(table(dir,"houses").length,1);
  const restored=[...badMap];restored[0]="webhouse_"+id+"=空地2";setMap(restored);
  const disposed=await ok(s,"house/sell",{houseId:id,refund:999999999},a);assert.equal(disposed.houseSaleResult.refund,5000000);assert.equal(map()[0],"空地2");assert.equal(bal(u).money,preSell.money+5000000);assert.equal(table(dir,"houses").length,0);
  await err(s,"house/sell",{houseId:id},a,400,/可能已出售|找不到你擁有/);
  assert.deepEqual(dbRun(dir,db=>db.prepare("PRAGMA foreign_key_check").all()),[]);
  console.log("V163_COMMERCE "+JSON.stringify({accounts:2,town0InsufficientNoWrite:true,controlledTown:3,build:6500000,refund:5000000,paid:result.paid,cashback:result.cashback,stockNotReplenished:true,ownerIsolation:true,missingMapNoWrite:true,strictClear:true,replayAfterRestart:true,corruptMapRollback:true,plotRestored:true,controlledMap:true,controlledFunds:true,controlledStock:true,actualHTTP:true,human:false}));
 }finally{await stop(s);rmSync(dir,{recursive:true,force:true});}
});
