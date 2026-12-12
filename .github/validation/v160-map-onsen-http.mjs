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
const {createHash}=await import("node:crypto");
const coupon=process.env.V160_LANE==="coupon";
function withDb(dir,mode,fn){const db=new DatabaseSync(join(dir,mode+".sqlite"));try{db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000");return fn(db);}finally{db.close();}}
const rows=(dir,mode,table)=>withDb(dir,mode,db=>db.prepare("SELECT * FROM "+table+" ORDER BY rowid").all());
const mapRows=(dir,mode)=>rows(dir,mode,"town_maps");
const digest=x=>createHash("sha256").update(JSON.stringify(x)).digest("hex");
async function rejects(s,path,body,cookie,status,message){const r=await req(s,path,body,cookie);assert.equal(r.status,status,path+" "+JSON.stringify(r.data));if(message)assert.equal(r.data.error,message);return r.data;}
test("V160 M87 actual HTTP map starter, owner town, edits, refusal and restart",{timeout:120000},async()=>{
 const dir=mkdtempSync(join(tmpdir(),"town-v160-map-"));let s;
 try{
  s=await start("solo",dir);
  const before=mapRows(dir,"solo");
  await rejects(s,"solo/map/starter",{},undefined,409,"請先建立角色");
  await rejects(s,"map/tile",{row:0,column:0,symbol:"銀行"},undefined,409,"請先建立角色");
  assert.deepEqual(mapRows(dir,"solo"),before);
  const created=await ok(s,"character",{name:"街區驗證者",gender:"other",stats});
  const own=created.character.townId,other=(own+1)%4;
  const {storeTownMap}=await import(pathToFileURL(join(root,"src/town-storage.mjs")).href);
  const {SOLO_STARTER_LAYOUT}=await import(pathToFileURL(join(root,"src/solo-starter-town.mjs")).href);
  const otherTiles=Array(192).fill("");otherTiles[0]="駅";
  withDb(dir,"solo",db=>{db.exec("DELETE FROM town_maps");storeTownMap(db,other,{tiles:otherTiles},"legacy");});
  const first=await ok(s,"solo/map/starter",{townId:other});
  assert.deepEqual(first.mapStarterResult,{townId:own,placed:SOLO_STARTER_LAYOUT.length,source:"web-solo-starter"});
  const expected=Array(192).fill("");for(const {row,column,symbol} of SOLO_STARTER_LAYOUT)expected[row*16+column]=symbol;
  let saved=mapRows(dir,"solo");assert.equal(saved.length,2);assert.deepEqual(JSON.parse(saved.find(x=>x.town_id===own).tiles_json),expected);assert.deepEqual(JSON.parse(saved.find(x=>x.town_id===other).tiles_json),otherTiles);
  await rejects(s,"solo/map/starter",{},undefined,400,"這座城鎮已有街區配置，不能用試玩配置覆蓋");
  assert.deepEqual(mapRows(dir,"solo"),saved);
  await ok(s,"map/tile",{townId:other,userId:999,row:0,column:0,symbol:"銀行"});
  expected[0]="銀行";saved=mapRows(dir,"solo");assert.deepEqual(JSON.parse(saved.find(x=>x.town_id===own).tiles_json),expected);assert.deepEqual(JSON.parse(saved.find(x=>x.town_id===other).tiles_json),otherTiles);
  for(const [body,message] of [[{row:12,column:0,symbol:"銀行"},"無效的街區格子位置"],[{row:0,column:0,symbol:"../../secret"},"不支援的街區圖示"]]){await rejects(s,"map/tile",body,undefined,400,message);assert.deepEqual(mapRows(dir,"solo"),saved);}
  await ok(s,"map/tile",{row:0,column:0,symbol:""});expected[0]="";
  saved=mapRows(dir,"solo");assert.deepEqual(JSON.parse(saved.find(x=>x.town_id===own).tiles_json),expected);
  await stop(s);s=null;s=await start("solo",dir);assert.deepEqual(mapRows(dir,"solo"),saved);
  const preview=await ok(s,"town/preview?townId="+own);assert.equal(preview.map.cells.length,192);assert.equal(preview.map.cells[0].category,"empty");
  console.log("V160_MAP "+JSON.stringify({own,other,placed:SOLO_STARTER_LAYOUT.length,mapDigest:digest(expected),otherUnchanged:true,invalidNoWrite:true,restart:true,actualHTTP:true,human:false}));
 }finally{await stop(s);rmSync(dir,{recursive:true,force:true});}
});
test("V160 M88 actual two-account HTTP active bath projection, guard, replay and owner isolation",{timeout:120000},async()=>{
 const dir=mkdtempSync(join(tmpdir(),"town-v160-onsen-"));let s;
 try{
  s=await start("multi",dir);const cookies=[];
  for(const [i,name] of [[0,"入浴甲"],[1,"入浴乙"]]){const r=await req(s,"register",{username:"v160bath_"+i,password:"isolated-pass-"+i});assert.equal(r.status,200);cookies.push(r.cookie);await ok(s,"character",{name,gender:"other",stats},r.cookie);}
  const [a,b]=cookies;
  const cs=rows(dir,"multi","characters");const [uid,other]=cs.map(x=>x.user_id);
  const {storeTownMap}=await import(pathToFileURL(join(root,"src/town-storage.mjs")).href);
  withDb(dir,"multi",db=>{db.exec("DELETE FROM town_maps");const tiles=Array(192).fill("");tiles[0]="温泉";for(const town of new Set(cs.map(x=>x.town_id)))storeTownMap(db,town,{tiles},"web-edited");if(coupon){db.exec("DELETE FROM character_coupons");for(const id of [uid,other])db.prepare("INSERT INTO character_coupons VALUES(?,0)").run(id);}});
  const map=mapRows(dir,"multi");await rejects(s,"solo/map/starter",{},a,403,"只有單機模式可以建立試玩街區");await rejects(s,"map/tile",{row:0,column:0,symbol:"銀行"},b,403,"多人模式只能由伺服器管理員匯入街區地圖");assert.deepEqual(mapRows(dir,"multi"),map);
  await ok(s,"state",undefined,a);await ok(s,"state",undefined,b);
  const visits=()=>rows(dir,"multi","onsen_visits");
  const ledger=()=>rows(dir,"multi","character_coupons").map(x=>[x.user_id,x.quantity]);
  const p={bathKey:"futuu",requestId:"v160_bath"};
  await rejects(s,"onsen/enter",{...p,bathKey:"invalid"},a,400,"未知的原版浴池");assert.equal(visits().length,0);
  const cash=rows(dir,"multi","characters").find(x=>x.user_id===uid).money;
  const entry=await ok(s,"onsen/enter",p,a),v=entry.onsenResult;
  assert.equal(v.replayed,false);assert.equal(v.bathKey,"futuu");assert.equal(entry.character.money,cash-v.entry.fee);
  const paid=visits(),paidChars=rows(dir,"multi","characters");
  const state=await ok(s,"state",undefined,a);
  assert.deepEqual(Object.keys(state).sort(),["character","gameTimeMs","gameTimeOffsetMs","gameTimeZone","maxBodyEnergy","maxBrainEnergy","mode","onsen","towns","user"].sort());
  assert.equal(state.onsen.active.id,v.id);assert.deepEqual(state.user,{username:"v160bath_0"});
  assert.equal(state.maxBodyEnergy,v.entry.maxima.body);assert.equal(state.maxBrainEnergy,v.entry.maxima.brain);
  assert.deepEqual(rows(dir,"multi","characters"),paidChars);assert.deepEqual(visits(),paid);
  const replay=await ok(s,"onsen/enter",p,a);assert.equal(replay.onsenResult.replayed,true);
  await rejects(s,"onsen/leave",{visitId:v.id},b,400,"找不到本人的入浴紀錄");
  for(const path of ["work","map/tile","inventory/legacy/use","inventory/open"])await rejects(s,path,{},a,409,"目前正在泡溫泉，請先離開浴池");
  assert.deepEqual(visits(),paid);assert.deepEqual(rows(dir,"multi","characters"),paidChars);
  if(coupon){assert.deepEqual(ledger(),[[uid,0],[other,0]]);assert.deepEqual(await ok(s,"inventory/open",{},b),{removed:true});assert.deepEqual(ledger(),[[uid,0]]);}
  await stop(s);s=null;s=await start("multi",dir);assert.deepEqual(visits(),paid);
  const active=await ok(s,"state",undefined,a);assert.equal(active.onsen.active.id,v.id);assert.deepEqual(rows(dir,"multi","characters"),paidChars);
  const left=await ok(s,"onsen/leave",{visitId:v.id},a);assert.equal(left.onsenResult.replayed,false);assert.ok(left.onsenResult.completedAt>=v.enteredAt);assert.equal(left.onsen.active,null);
  const closed=visits();const again=await ok(s,"onsen/leave",{visitId:v.id},a);assert.equal(again.onsenResult.replayed,true);assert.deepEqual(visits(),closed);
  if(coupon){assert.deepEqual(ledger(),[[uid,0]]);assert.deepEqual(await ok(s,"inventory/open",{},a),{removed:true});assert.deepEqual(ledger(),[]);}
  console.log("V160_ONSEN "+JSON.stringify({accounts:2,fee:v.entry.fee,bath:v.bathKey,activeReadOnly:true,guardPaths:4,otherLeaveRejected:true,entryReplay:true,exitReplay:true,restart:true,couponGuard:coupon,actualHTTP:true,controlledMap:true,human:false}));
 }finally{await stop(s);rmSync(dir,{recursive:true,force:true});}
});
