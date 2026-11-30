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


test("SC-02 real multi HTTP profile directory, typed invite acceptance, date, privacy and restart",async()=>{
 let srv=await start("multi");const directory=srv.directory;
 try{
  assert.equal((await api(srv.url,"family/overview")).status,401);
  const accounts=[];
  for(let i=1;i<=3;i++){
   const a=await api(srv.url,"register",{username:"family_http_"+i,password:"family-pass-123"});
   assert.equal(a.status,200);
   assert.equal((await api(srv.url,"character",{name:"家庭居民"+i,gender:i===2?"female":"male",stats:defaultStats()},a.cookie)).status,200);
   accounts.push(a);
  }
  const [a,b,c]=accounts;
  const run=(who,data)=>api(srv.url,"family/action",data,who.cookie);
  const read=(who,query="")=>api(srv.url,"family/overview"+query,undefined,who.cookie);
  assert.equal((await run(a,{action:"register",input:{},requestId:"low_love"})).status,400);
  // Controlled high-LOVE prerequisite only; actual profiles, consent, date and mail via routes.
  const seed=new DatabaseSync(join(directory,"multi.sqlite"));
  try{seed.prepare("UPDATE characters SET stats_json=?,money=1000000").run(JSON.stringify({...defaultStats(),love:200}));}finally{seed.close();}
  for(const [i,who] of accounts.entries())assert.equal((await run(who,{action:"register",input:{comment:"玩家"+i},requestId:"profile_"+i})).status,200);
  const overview=(await read(a)).result;
  assert.equal(overview.profiles.length,2);assert.equal(overview.dates.length,55);
  const target=(await read(a,"?name="+encodeURIComponent("家庭居民2"))).result.profiles[0];
  assert.equal(target.name,"家庭居民2");assert.equal(target.comment,"玩家1");
  assert.equal(target.assets,1000000);
  assert.equal((await read(a,"?p1=invalid")).status,400);
  const invite={action:"invite",kind:"lover",target:target.userId,message:"<b>一起玩</b>",requestId:"http_invite",userId:999};
  const iv=await run(a,invite);assert.equal(iv.status,200,JSON.stringify(iv.result));
  assert.equal((await run(a,invite)).result.familyResult.replayed,true);
  const inviteId=iv.result.familyResult.inviteId;
  const mail=(await api(srv.url,"state",undefined,b.cookie)).result.mailbox;
  assert.equal(mail.length,1);assert.equal(mail[0].familySubjectId,inviteId);
  assert.equal(mail[0].message,"<b>一起玩</b>");
  assert.equal((await api(srv.url,"state",undefined,c.cookie)).result.mailbox.length,0);
  const accept={action:"accept",inviteId,message:"同意",requestId:"http_accept"};
  assert.equal((await run(c,accept)).status,400);
  const accepted=await run(b,accept);assert.equal(accepted.status,200,JSON.stringify(accepted.result));
  const relationId=accepted.result.familyResult.relationId;
  const date={action:"date",relationId,name:"テニスをする",payment:"cash",requestId:"http_date",cost:1,now:0};
  assert.equal((await run(c,date)).status,400);
  const dated=await run(a,date);assert.equal(dated.status,200,JSON.stringify(dated.result));
  assert.equal(dated.result.familyResult.cost,3000);assert.equal(dated.result.character.money,997000);
  assert.equal((await run(a,{...date,requestId:"http_date_again"})).status,400);
  assert.equal((await run(b,{...date,requestId:"http_date_early"})).status,400);
  assert.equal((await read(c)).result.relations.length,0);
  // Controlled named child and archived food; action itself goes through the authenticated HTTP path.
  const feedSeed=new DatabaseSync(join(directory,"multi.sqlite"));let childId;
  try{
   const ids=feedSeed.prepare("SELECT user_id FROM characters WHERE name IN ('家庭居民1','家庭居民2') ORDER BY user_id").all().map(r=>r.user_id);
   const sec=Math.floor(Date.now()/1000),child={name:"測試子女",sex:"f",bornAt:sec-16*86400,lastCareAt:sec-10801,lastFedAt:sec-10801,height:50,weight:3,stats:Object.fromEntries(Object.keys(defaultStats()).map(k=>[k,0])),total:0,independent:false};
   childId=Number(feedSeed.prepare("INSERT INTO family_children(a_id,b_id,naming_actor,data_json) VALUES(?,?,?,?)").run(ids[0],ids[1],ids[0],JSON.stringify(child)).lastInsertRowid);
   const f=Array(33).fill("0");f[0]="食料品";f[1]="受控食物";f[9]="無";f[11]="10";f[21]="1";f[22]="回";f[23]="60";f[25]="500";f[26]=String(sec);f[30]=String(sec);
   feedSeed.prepare("INSERT INTO legacy_inventory_items(user_id,original_id,source_line,category,original_name,effect,durability,durability_unit,purchased_at,last_used_at,raw_fields_json) VALUES(?,'__web_retail__',1000001,?,?,?,?,?,?,?,?)").run(ids[0],f[0],f[1],f[9],1,"回",sec,sec,JSON.stringify(f));
  }finally{feedSeed.close();}
  const feed={action:"feed",childId,name:"受控食物",requestId:"http_feed"};
  assert.deepEqual((await read(a)).result.feedingFoods,[{name:"受控食物",rows:1}]);
  assert.equal((await run(c,feed)).status,400);
  const fed=await run(a,feed);assert.equal(fed.status,200,JSON.stringify(fed.result));
  assert.equal(fed.result.familyResult.consumed[0].remaining,0);
  assert.deepEqual((await read(a)).result.feedingFoods,[]);
  assert.equal((await run(a,feed)).result.familyResult.replayed,true);
  const rank={action:"rank-couples",requestId:"http_rank"};
  const ranks=await run(a,rank);
  assert.equal(ranks.status,200);assert.equal(ranks.result.familyResult.couples[0].total,5);
  assert.equal((await run(a,rank)).result.familyResult.replayed,true);
  assert.equal((await run(a,{...rank,action:"rank-children"})).status,400);
  const cross=await fetch(srv.url+"/api/family/action",{method:"POST",headers:{"Content-Type":"application/json",Cookie:a.cookie,Origin:"https://invalid.example"},body:JSON.stringify(date)});
  assert.equal(cross.status,403);
  await srv.stop({preserveData:true});srv=await start("multi",null,directory);
  assert.equal((await run(a,date)).result.familyResult.replayed,true);
  assert.equal((await run(a,feed)).result.familyResult.replayed,true);
  assert.deepEqual((await read(a)).result.feedingFoods,[]);
  assert.equal((await read(b)).result.relations[0].total,5);
  assert.equal((await run(b,{action:"break",relationId,requestId:"http_break"})).status,200);
  assert.equal((await read(a)).result.relations.length,0);
  assert.equal((await run(a,rank)).result.familyResult.couples[0].total,5);
  assert.equal((await run(b,accept)).result.familyResult.replayed,true);
  assert.equal((await read(a)).result.relations.length,0);
 }finally{await srv.stop();}
});
test("SC-02 solo cannot manufacture another player or family through routes",async()=>{
 const srv=await start("solo");
 try{
  assert.equal((await api(srv.url,"character",{name:"單機家庭",gender:"other",stats:defaultStats()})).status,200);
  assert.equal((await api(srv.url,"family/overview")).status,403);
  assert.equal((await api(srv.url,"family/action",{action:"invite",target:2,kind:"lover",message:"邀請",requestId:"solo_invite"})).status,403);
 }finally{await srv.stop();}
});
