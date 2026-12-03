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
  if(!existingDirectory)writeFileSync(join(directory,"v52-clock"),String(Date.UTC(2026,11,1,4)));
  const child = spawn(process.execPath, ["--import","data:text/javascript,"+encodeURIComponent("import {readFileSync} from 'node:fs'; Date.now=()=>Number(readFileSync(process.env.DATA_DIR+'/v52-clock','utf8')); Math.random=()=>0.5;"),"src/server.mjs"], {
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



import {storeTownMap} from "../src/town-storage.mjs";
import {decodeLegacyText,parseLegacyJobs} from "../src/engine.mjs";
import {parseFamilyRules} from "../src/social-family-source.mjs";
const t0=Date.UTC(2026,11,1,4),day=86400000;
const source=name=>decodeLegacyText(readFileSync(resolve(root,"../"+name)));
const jobs=parseLegacyJobs(source("dat_dir/job.cgi"));
const rules=parseFamilyRules(source("town_ini.cgi"),source("kekkon.cgi"),source("dat_dir/love.cgi"));
const clock=(srv,t)=>writeFileSync(join(srv.directory,"v52-clock"),String(t));
async function actors(srv){
 const out=[];for(const i of [1,2,3]){
  const a=await api(srv.url,"register",{username:"v52_actor_"+i,password:"v52-password-"+i});assert.equal(a.status,200);
  assert.equal((await api(srv.url,"character",{name:"新聞居民"+i,gender:i===2?"female":"male",stats:defaultStats()},a.cookie)).status,200);out.push(a);
 }return out;
}
function inspect(dir,sql,write=false){
 const db=new DatabaseSync(join(dir,"multi.sqlite"),{readOnly:!write});try{assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);return sql(db);}finally{db.close();}
}

import {recordFamilyMailInTransaction} from "../src/private-mail.mjs";
const original=source("kekkon.cgi"), ini=source("town_ini.cgi");
assert.match(ini,/\$news_kensuu\s*=\s*'100'/);
for(const literal of ['&news_kiroku("恋人","$nameさんと$aite_nameさんが恋人になりました。");','&news_kiroku("結婚","$nameさんと$aite_nameさんが結婚しました。");','&news_kiroku("別れ","$cn_name1さんと$cn_name2さんが別れました。");','&news_kiroku("$syutu","$news_messe");','&news_kiroku("就職","$kodziritu_oya1さんと$kodziritu_oya2さんの子供「$kod_name」さんが自立して$job_nameになりました。");']) assert.ok(original.includes(literal),literal);
test("V52 original global family news: acceptance, marriage, naming, independence, break; 100 cap, atomic receipt, third-town reader, replay and restart",async()=>{
 let srv=await start("multi"),dir=srv.directory;
 try{
  const [a,b,c]=await actors(srv), call=(who,path,data)=>api(srv.url,path,data,who.cookie),family=(who,data)=>call(who,"family/action",data);
  assert.equal((await api(srv.url,"town/news")).status,401);
  const feed=async who=>{const n=await call(who,"town/news");assert.equal(n.status,200,JSON.stringify(n.result));return n.result.news;};
  assert.deepEqual(await feed(c),[]);
  inspect(dir,d=>{d.prepare("UPDATE characters SET stats_json=?,money=1000000").run(JSON.stringify({...defaultStats(),love:200}));d.prepare("UPDATE characters SET town_id=3 WHERE user_id=3").run();
   const add=d.prepare("INSERT INTO town_news(created_at,category,original_message,details_json) VALUES(?,?,?,?)");
   for(let i=1;i<=100;i++)add.run(t0-1000,"受控歷史","fixture-"+i,"{}");
  },true);
  const snapshot=()=>inspect(dir,d=>Object.fromEntries(["town_news","family_relations","family_invites","family_receipts","family_spouses","family_children","private_mail_events","gift_mail_messages","family_mail_links"].map(t=>[t,d.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()])));
  const shared=async (category,message,oldest)=>{const rows=await feed(c);assert.equal(rows.length,100);assert.equal(rows[0].category,category);assert.equal(rows[0].originalMessage,message);assert.equal(rows.at(-1).originalMessage,"fixture-"+oldest);assert.deepEqual(await feed(a),rows);assert.deepEqual(await feed(b),rows);assert.deepEqual(rows.map(r=>r.id),snapshot().town_news.map(r=>r.id).reverse());return rows;};
  for(const [i,who] of [a,b,c].entries())assert.equal((await family(who,{action:"register",input:{comment:"新聞"+i},requestId:"v52_profile_"+i})).status,200);
  const invite=async(kind,id)=>{const r=await family(a,{action:"invite",kind,target:2,message:"邀請",requestId:id});assert.equal(r.status,200,JSON.stringify(r.result));return r.result.familyResult.inviteId;};
  const accept={action:"accept",inviteId:await invite("lover","v52_lover_invite"),message:"同意",requestId:"v52_lover_accept"};
  const before=snapshot();assert.equal((await family(c,accept)).status,400);assert.deepEqual(snapshot(),before);
  inspect(dir,d=>d.exec("CREATE TRIGGER v52_news_fault BEFORE INSERT ON family_receipts BEGIN SELECT RAISE(ABORT,'v52 receipt fault'); END;"),true);
  try{const failed=await family(b,accept);assert.equal(failed.status,400);assert.match(failed.result.error,/v52 receipt fault/);assert.deepEqual(snapshot(),before,"news insertion and trimming, mail, relation, invite and receipt rollback together");}
  finally{inspect(dir,d=>d.exec("DROP TRIGGER v52_news_fault"),true);}
  const ok=await family(b,accept);assert.equal(ok.status,200,JSON.stringify(ok.result));const relationId=ok.result.familyResult.relationId;
  await shared("恋人","新聞居民2さんと新聞居民1さんが恋人になりました。",2);
  const afterLover=snapshot();assert.equal((await family(b,accept)).result.familyResult.replayed,true);assert.deepEqual(snapshot(),afterLover);
  const m=Math.max(rules.marriageEach,Math.ceil(rules.marriageTotal/5));
  inspect(dir,d=>d.prepare("UPDATE family_relations SET memories_json=? WHERE id=?").run(JSON.stringify(Array(5).fill(m)),relationId),true);
  const marry={action:"accept",inviteId:await invite("spouse","v52_spouse_invite"),message:"同意",requestId:"v52_spouse_accept"};
  assert.equal((await family(b,marry)).status,200);await shared("結婚","新聞居民2さんと新聞居民1さんが結婚しました。",3);
  // Controlled pending child and notification only. Actual naming/decline, ranking and news use HTTP.
  const child=()=>inspect(dir,d=>{const now=Math.floor(t0/1000),data={name:"",sex:"m",bornAt:now,lastCareAt:now,lastFedAt:now,height:50,weight:3,stats:Object.fromEntries(Object.keys(defaultStats()).map(k=>[k,0])),total:0,independent:false};const id=Number(d.prepare("INSERT INTO family_children(a_id,b_id,naming_actor,data_json) VALUES(1,2,2,?)").run(JSON.stringify(data)).lastInsertRowid);
   recordFamilyMailInTransaction(d,{senderId:1,recipientId:2,kind:"naming",subjectId:id,message:"請決定子女的名字。",now:t0,inboxOnly:true});return id;},true);
  const childId=child(),declineId=child(),preName=snapshot();
  const name={action:"name",childId,name:"新聞子",requestId:"v52_child_name"};
  assert.equal((await family(a,name)).status,400);assert.deepEqual(snapshot(),preName);
  const named=await family(b,name);assert.equal(named.status,200,JSON.stringify(named.result));
  const category=rules.randomSex?"男出産":"出産",desc=rules.randomSex?"元気な男の子":"子供";
  await shared(category,"新聞居民2さんと新聞居民1さんとの間に"+desc+"が産まれました。「新聞子」ちゃんと命名したようです。",4);
  const birth=snapshot();assert.equal((await family(b,name)).result.familyResult.replayed,true);assert.deepEqual(snapshot(),birth);
  const declined=await family(b,{action:"name",childId:declineId,name:"",decline:true,requestId:"v52_decline"});assert.equal(declined.status,200,JSON.stringify(declined.result));assert.deepEqual(snapshot().town_news,birth.town_news);
  inspect(dir,d=>{const row=d.prepare("SELECT data_json FROM family_children WHERE id=?").get(childId),data=JSON.parse(row.data_json);data.bornAt=Math.floor(t0/1000)-19*86400;data.lastFedAt=Math.floor(t0/1000);d.prepare("UPDATE family_children SET data_json=? WHERE id=?").run(JSON.stringify(data),childId);},true);
  const beforeRank=snapshot();assert.equal((await call(c,"family/overview")).status,200);assert.deepEqual(snapshot(),beforeRank);
  const rank={action:"rank-children",requestId:"v52_rank_children"};
  const ranked=await family(c,rank);assert.equal(ranked.status,200,JSON.stringify(ranked.result));
  const independent=JSON.parse(snapshot().family_children.find(r=>r.id===childId).data_json);assert.equal(independent.independent,true);assert.ok(independent.job);
  await shared("就職","新聞居民2さんと新聞居民1さんの子供「新聞子」さんが自立して"+independent.job+"になりました。",5);
  const afterRank=snapshot();assert.equal((await family(c,rank)).result.familyResult.replayed,true);assert.deepEqual(snapshot(),afterRank);
  const br={action:"break",relationId,requestId:"v52_break"};
  assert.equal((await family(c,br)).status,400);assert.deepEqual(snapshot(),afterRank);
  assert.equal((await family(a,br)).status,200);const end=await shared("別れ","新聞居民2さんと新聞居民1さんが別れました。",6);
  const done=snapshot();await srv.stop({preserveData:true});srv=await start("multi",null,dir);
  assert.deepEqual(await feed(c),end);
  for(const [who,request] of [[b,accept],[b,marry],[b,name],[c,rank],[a,br]]){const replay=await family(who,request);assert.equal(replay.status,200,JSON.stringify(replay.result));assert.equal(replay.result.familyResult.replayed,true);}
  assert.deepEqual(snapshot(),done);assert.deepEqual(await feed(c),end);
  console.log("V52_FAMILY_NEWS "+JSON.stringify({actualHTTP:true,thirdTown:true,sqlite:true,cap:100,rollback:true,replay:true,restart:true,controlled:true,human:false}));
 }finally{await srv.stop();}
});
