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



function dbRun(dir,mode,fn){const db=new DatabaseSync(join(dir,mode+".sqlite"));try{db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000");return fn(db);}finally{db.close();}}
const tables=["users","characters","houses","house_events","room_settings","room_posts","bank_accounts","bank_ledger","inventory_items","character_coupons","character_events","legacy_item_use_history","legacy_inventory_items","town_maps","solo_clock"];
const rows=(dir,mode,ts=tables)=>dbRun(dir,mode,db=>Object.fromEntries(ts.map(t=>[t,db.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()])));
async function deny(s,path,body,cookie,status,message){const r=await req(s,path,body,cookie);assert.equal(r.status,status,JSON.stringify(r.data));if(message)assert.match(r.data.error,message);}
test("V161 M89 true solo HTTP delete refusal, late rollback, identity replacement, persistence and rebuild",{timeout:120000},async()=>{
 const dir=mkdtempSync(join(tmpdir(),"town-v161-delete-"));let s;
 try{
  s=await start("solo",dir);const path="solo/character/delete",name="重建驗證者";
  await deny(s,path,{confirm:true,characterName:name},undefined,400,/沒有可刪除/);
  await ok(s,"character",{name,gender:"other",stats});
  await ok(s,"move",{townId:3});
  await ok(s,"map/tile",{row:0,column:0,symbol:"空地2"});
  await ok(s,"map/tile",{row:0,column:1,symbol:"銀行"});
  dbRun(dir,"solo",db=>db.prepare("UPDATE characters SET money=20000000 WHERE name=?").run(name));
  const built=await ok(s,"house/build",{row:0,column:0,image:"house/kamakura.gif",interiorRank:3,payment:"cash"});
  const houseId=built.houses[0].id;
  await ok(s,"house/room/config",{houseId,slots:[{type:"0",title:"驗證留言板"}]});
  await ok(s,"house/room/post",{houseId,slotIndex:0,body:"應清除"});
  await ok(s,"bank",{action:"deposit",amount:2000});
  const clock=await ok(s,"solo/time/advance",{preset:"5m"});assert.equal(clock.gameTimeOffsetMs,300000);
  dbRun(dir,"solo",db=>{const uid=db.prepare("SELECT id FROM users WHERE username='__local_player__'").get().id;db.prepare("INSERT INTO character_coupons(user_id,quantity) VALUES(?,?)").run(uid,3);db.prepare("INSERT INTO inventory_items(user_id,item_key,active_until,last_purchased_at) VALUES(?,?,?,?)").run(uid,"health-insurance",clock.gameTimeMs+86400000,clock.gameTimeMs);});
  const initial=rows(dir,"solo");const old=initial.users.find(u=>u.username==="__local_player__");assert.ok(old);assert.equal(initial.houses.length,1);assert.equal(initial.room_posts.length,1);assert.ok(initial.bank_ledger.length);assert.equal(initial.character_coupons.length,1);
  for(const confirm of [false,"true",1,undefined]){await deny(s,path,{confirm,characterName:name},undefined,400,/請先確認/);assert.deepEqual(rows(dir,"solo"),initial);}
  await deny(s,path,{confirm:true,characterName:"錯誤姓名"},undefined,400,/名稱不符/);assert.deepEqual(rows(dir,"solo"),initial);
  const correct={confirm:true,characterName:name,userId:999,username:"spoof"};
  const map=initial.town_maps.find(x=>x.town_id===3);
  dbRun(dir,"solo",db=>{const tiles=JSON.parse(map.tiles_json);tiles[0]="銀行";db.prepare("UPDATE town_maps SET tiles_json=? WHERE town_id=3").run(JSON.stringify(tiles));});
  const broken=rows(dir,"solo");await deny(s,path,correct,undefined,400,/街區地圖不一致/);assert.deepEqual(rows(dir,"solo"),broken);
  dbRun(dir,"solo",db=>db.prepare("UPDATE town_maps SET tiles_json=? WHERE town_id=3").run(map.tiles_json));assert.deepEqual(rows(dir,"solo"),initial);
  dbRun(dir,"solo",db=>db.exec("CREATE TRIGGER v161_late_abort BEFORE DELETE ON users WHEN OLD.username='__local_player__' BEGIN SELECT RAISE(ABORT,'v161-late-delete-fault'); END;"));
  await deny(s,path,correct,undefined,400,/v161-late-delete-fault/);assert.deepEqual(rows(dir,"solo"),initial);
  dbRun(dir,"solo",db=>db.exec("DROP TRIGGER v161_late_abort"));
  const deleted=await ok(s,path,correct);assert.equal(deleted.character,null);assert.deepEqual(deleted.deletion,{deletedCharacter:name,restoredHouses:1});assert.equal(deleted.gameTimeOffsetMs,300000);
  const after=rows(dir,"solo"),fresh=after.users.find(u=>u.username==="__local_player__");assert.ok(fresh);assert.notEqual(fresh.password_salt,old.password_salt);
  for(const t of tables.filter(t=>!["users","town_maps","solo_clock"].includes(t)))assert.equal(after[t].length,0,t);
  const tiles=JSON.parse(after.town_maps.find(x=>x.town_id===3).tiles_json);assert.equal(tiles[0],"空地2");assert.equal(tiles[1],"銀行");
  const original=JSON.parse(map.tiles_json);assert.deepEqual(tiles.slice(1),original.slice(1));assert.deepEqual(after.town_maps.filter(x=>x.town_id!==3),initial.town_maps.filter(x=>x.town_id!==3));assert.deepEqual(after.solo_clock,initial.solo_clock);
  assert.deepEqual(dbRun(dir,"solo",db=>db.prepare("PRAGMA foreign_key_check").all()),[]);
  await stop(s);s=null;s=await start("solo",dir);
  assert.equal((await ok(s,"state")).character,null);assert.deepEqual(rows(dir,"solo"),after);
  await deny(s,path,correct,undefined,400,/沒有可刪除/);assert.deepEqual(rows(dir,"solo"),after);
  const rebuilt=await ok(s,"character",{name,gender:"female",stats});assert.equal(rebuilt.character.name,name);assert.equal(rebuilt.houses.length,0);assert.equal(rebuilt.bankLedger.length,0);assert.equal(rebuilt.gameTimeOffsetMs,300000);
  console.log("V161_DELETE "+JSON.stringify({confirmRefusals:4,wrongName:true,brokenMapRollback:true,lateTriggerRollback:true,restoredHouses:1,cascadeTables:12,newCredentials:true,restart:true,rebuild:true,actualHTTP:true,controlled:true,human:false}));
 }finally{await stop(s);rmSync(dir,{recursive:true,force:true});}
});
test("V161 M89 true multi HTTP deletion refusal and two-account isolation across restart",{timeout:120000},async()=>{
 const dir=mkdtempSync(join(tmpdir(),"town-v161-multi-delete-"));let s;
 try{
  s=await start("multi",dir);const path="solo/character/delete";
  await deny(s,path,{confirm:true,characterName:"甲"},undefined,401);
  const cookies=[];
  for(const [i,name] of [[0,"刪角甲"],[1,"刪角乙"]]){const r=await req(s,"register",{username:"v161del_"+i,password:"isolated-pass-"+i});assert.equal(r.status,200);cookies.push(r.cookie);await ok(s,"character",{name,gender:"other",stats},r.cookie);}
  const ts=["users","characters","sessions","town_maps"],before=rows(dir,"multi",ts);
  for(const [i,c] of cookies.entries()){await deny(s,path,{},c,403,/只有單人模式/);await deny(s,path,{confirm:true,characterName:i?"刪角甲":"刪角乙",userId:before.characters[1-i].user_id},c,403,/只有單人模式/);assert.deepEqual(rows(dir,"multi",ts),before);}
  await stop(s);s=null;s=await start("multi",dir);
  assert.deepEqual(rows(dir,"multi",ts),before);
  assert.equal((await ok(s,"state",undefined,cookies[0])).character.name,"刪角甲");assert.equal((await ok(s,"state",undefined,cookies[1])).character.name,"刪角乙");
  console.log("V161_MULTI "+JSON.stringify({anonymous401:true,authenticated403:4,accounts:2,restart:true,actualHTTP:true,human:false}));
 }finally{await stop(s);rmSync(dir,{recursive:true,force:true});}
});
