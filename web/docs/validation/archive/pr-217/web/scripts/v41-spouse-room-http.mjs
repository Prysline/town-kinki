import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync,readFileSync,mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const delay = ms => new Promise(done => setTimeout(done, ms));
async function start(mode, seed, existingDirectory = null, extraEnv = {}) {
  const directory = existingDirectory ?? mkdtempSync(join(tmpdir(), "town-web-"));
  if (seed) seed(directory);
  const child = spawn(process.execPath, ["src/server.mjs"], {
    cwd: root, env: { ...process.env, HOST: "127.0.0.1", GAME_MODE: mode, DATA_DIR: directory, ...extraEnv, PORT: "0" }
  });
  let log = "", stdout = "";
  child.stdout.on("data", data => { stdout += data; log += data; });
  child.stderr.on("data", data => { log += data; });
  let url;
  let ready = false;
  for (let i = 0; i < 90; i++) {
    if (child.exitCode !== null) break;
    // 等子程序真正完成 OS bind 才連線，不把釋放後的空埠當成保留埠。
    url = stdout.match(/^TOWN Web \[(?:solo|multi)\] (http:\/\/127\.0\.0\.1:[1-9]\d*)\r?\n/m)?.[1];
    if (!url) { await delay(100); continue; }
    try {
      const response = await fetch(url + "/api/state", { signal: AbortSignal.timeout(400) });
      if (response.ok) { ready = true; break; }
    } catch {}
    await delay(100);
  }
  if (!ready) {
    child.kill();
    throw new Error("無法啟動測試伺服器：" + log);
  }
  return {
    url, directory,
    async stop({preserveData=false}={}) {
      if (child.exitCode === null) {
        const exited = new Promise(done => child.once("exit", done));
        child.kill();
        await Promise.race([exited, delay(1500)]);
      }
      if(!preserveData) rmSync(directory, { force: true, recursive: true });
    }
  };
}
async function api(base, route, body, cookie) {
  const response = await fetch(base + "/api/" + route, {
    method: body === undefined ? "GET" : "POST",
    headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return {
    status: response.status, result: await response.json(),
    cookie: response.headers.get("set-cookie")?.split(";")[0]
  };
}

const defaultStats = () => Object.fromEntries(["kokugo","suugaku","rika","syakai","eigo","ongaku","bijutu","looks","tairyoku","kenkou","speed","power","wanryoku","kyakuryoku","love","unique","etti"].map(key => [key,20]));



test("V41 real HTTP spouse consent, residential board author ACL, rollback, restart and divorce",async()=>{
 let srv=await start("multi");const directory=srv.directory;
 try{
  const accounts=[];
  for(const i of [1,2,3]){
   const a=await api(srv.url,"register",{username:"v41_room_"+i,password:"v41-room-password-"+i});assert.equal(a.status,200);
   const c=await api(srv.url,"character",{name:"家庭權限"+i,gender:i===2?"female":"male",stats:defaultStats()},a.cookie);assert.equal(c.status,200);accounts.push(a);
  }
  const [a,b,c]=accounts;
  const send=(who,route,data)=>api(srv.url,route,data,who?.cookie);
  const family=(who,data)=>send(who,"family/action",data);
  const database=join(directory,"multi.sqlite");
  const seed=new DatabaseSync(database);
  try{
   const {storeTownMap}=await import("../src/town-storage.mjs");
   const tiles=Array(192).fill("");tiles[0]="空地";storeTownMap(seed,0,{tiles},"web-edited");
   seed.prepare("UPDATE characters SET town_id=0,stats_json=?,money=90000000").run(JSON.stringify({...defaultStats(),love:200}));
  }finally{seed.close();}
  for(const [i,who] of accounts.entries())assert.equal((await family(who,{action:"register",input:{comment:"玩家"+i},requestId:"v41_profile_"+i})).status,200);
  const built=await send(a,"house/build",{row:0,column:0,image:"house/kamakura.gif",interiorRank:2,payment:"cash"});
  assert.equal(built.status,200,JSON.stringify(built.result));const houseId=built.result.houses[0].id;
  const cfg=(who,slots)=>send(who,"house/room/config",{houseId,slots});
  const post=(who,slotIndex,body)=>send(who,"house/room/post",{houseId,slotIndex,body});
  const del=(who,postId)=>send(who,"house/room/delete",{houseId,postId});
  const visit=(who,slot=0)=>send(who,"house/visit?houseId="+houseId+"&slot="+slot);
  const slots=[{type:"3",title:"家庭公告"},{type:"0",title:"一般留言"}];
  assert.equal((await cfg(a,slots)).status,200);
  assert.equal((await cfg(b,slots)).status,400);
  const target=(await send(a,"family/overview?name="+encodeURIComponent("家庭權限2"))).result.profiles[0].userId;
  const iv=await family(a,{action:"invite",kind:"lover",target,message:"交往",requestId:"v41_lover_invite"});assert.equal(iv.status,200);
  const ac=await family(b,{action:"accept",inviteId:iv.result.familyResult.inviteId,message:"同意",requestId:"v41_lover_accept"});assert.equal(ac.status,200);const relationId=ac.result.familyResult.relationId;
  assert.equal((await cfg(b,slots)).status,400);
  const proposal={action:"invite",kind:"spouse",target,message:"求婚",requestId:"v41_proposal"};
  assert.equal((await family(a,proposal)).status,400);
  const memories=new DatabaseSync(database);
  try{memories.prepare("UPDATE family_relations SET memories_json=? WHERE id=?").run("[100,100,100,100,100]",relationId);}finally{memories.close();}
  const pr=await family(a,proposal);assert.equal(pr.status,200,JSON.stringify(pr.result));
  const accept={action:"accept",inviteId:pr.result.familyResult.inviteId,message:"同意結婚",requestId:"v41_marriage_accept"};
  assert.equal((await family(c,accept)).status,400);assert.equal((await family(b,accept)).status,200);
  assert.equal((await family(b,accept)).result.familyResult.replayed,true);
  const spouse=await visit(b);assert.equal(spouse.result.owner,false);assert.equal(spouse.result.spouse,true);assert.equal(spouse.result.canPost,true);
  assert.equal((await cfg(b,slots)).status,200);assert.equal((await cfg(c,slots)).status,400);
  assert.equal((await post(c,0,"第三方公告")).status,400);
  const pa=await post(a,0,"屋主公告"),pb=await post(b,0,"配偶公告"),pc=await post(b,1,"一般留言");
  for(const x of [pa,pb,pc])assert.equal(x.status,200,JSON.stringify(x.result));
  const ownerPost=pa.result.roomResult.postId,spousePost=pb.result.roomResult.postId,ordinaryPost=pc.result.roomResult.postId;
  const read=()=>{const d=new DatabaseSync(database,{readOnly:true});try{assert.deepEqual(d.prepare("PRAGMA foreign_key_check").all(),[]);return {rooms:d.prepare("SELECT * FROM room_settings ORDER BY owner_user_id").all(),posts:d.prepare("SELECT * FROM room_posts ORDER BY id").all(),spouses:d.prepare("SELECT * FROM family_spouses ORDER BY user_id").all()};}finally{d.close();}};
  const before=read();assert.equal(before.rooms.length,1);assert.deepEqual(before.posts.map(x=>[x.owner_user_id,x.author_user_id,x.board_type]),[[1,1,"3"],[1,2,"3"],[1,2,"0"]]);assert.equal(before.spouses.length,2);
  for(const [who,id] of [[a,spousePost],[b,ownerPost],[c,spousePost]])assert.equal((await del(who,id)).status,400);
  assert.deepEqual(read(),before);
  for(const [who,own] of [[a,ownerPost],[b,spousePost],[c,null]]){const view=await visit(who);assert.equal(view.status,200);assert.deepEqual(view.result.posts.filter(x=>x.canDelete).map(x=>x.id),own?[own]:[]);}
  const fault=new DatabaseSync(database);
  try{fault.exec("CREATE TRIGGER v41_room_fault BEFORE DELETE ON room_posts BEGIN SELECT RAISE(ABORT,'v41 fault'); END;");
   const failure=await del(a,ownerPost);assert.equal(failure.status,400);assert.match(failure.result.error,/v41 fault/);assert.deepEqual(read(),before);
  }finally{fault.exec("DROP TRIGGER IF EXISTS v41_room_fault");fault.close();}
  await srv.stop({preserveData:true});srv=await start("multi",null,directory);
  assert.deepEqual(read(),before);assert.equal((await visit(b)).result.spouse,true);
  assert.equal((await del(a,ownerPost)).status,200);
  const divorce={action:"break",relationId,requestId:"v41_divorce"};
  assert.equal((await family(c,divorce)).status,400);assert.equal((await family(b,divorce)).status,200);
  assert.equal((await family(b,divorce)).result.familyResult.replayed,true);
  const after=read();assert.equal(after.spouses.length,0);
  assert.equal((await del(b,spousePost)).status,400);assert.equal((await cfg(b,slots)).status,400);assert.equal((await post(b,0,"離婚後公告")).status,400);
  const former=await visit(b);assert.equal(former.result.spouse,undefined);assert.equal(former.result.editableSlots,null);assert.equal(former.result.canPost,false);assert.equal(former.result.posts[0].canDelete,false);
  assert.deepEqual(read(),after);
  assert.equal((await del(b,ordinaryPost)).status,200);assert.deepEqual(read().posts.map(x=>x.id),[spousePost]);
  console.log("V41_SPOUSE_ROOM "+JSON.stringify({trueHttp:true,consent:true,authorAcl:true,rollback:true,restart:true,divorce:true,ordinaryBoard:true,controlled:true,human:false}));
 }finally{await srv.stop();}
});
