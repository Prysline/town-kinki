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
  if(!existingDirectory)writeFileSync(join(directory,"v54-clock"),String(Date.UTC(2026,11,1,4)));
  const child = spawn(process.execPath, ["--import","data:text/javascript,"+encodeURIComponent("import {readFileSync} from 'node:fs'; Date.now=()=>Number(readFileSync(process.env.DATA_DIR+'/v54-clock','utf8')); Math.random=()=>0.5;"),"src/server.mjs"], {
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
const clock=(srv,t)=>writeFileSync(join(srv.directory,"v54-clock"),String(t));
async function actors(srv){
 const out=[];for(const i of [1,2,3,4]){
  const a=await api(srv.url,"register",{username:"v54_actor_"+i,password:"v54-password-"+i});assert.equal(a.status,200);
  assert.equal((await api(srv.url,"character",{name:"逾期居民"+i,gender:i===2?"female":"male",stats:defaultStats()},a.cookie)).status,200);out.push(a);
 }return out;
}
function inspect(dir,sql,write=false){
 const db=new DatabaseSync(join(dir,"multi.sqlite"),{readOnly:!write});try{assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);return sql(db);}finally{db.close();}
}

const original=source("kekkon.cgi"),ini=source("town_ini.cgi");
const getDays=key=>Number(new RegExp("\\$"+key+"\\s*=\\s*'(\\d+)'").exec(ini)[1]);
const loverDays=getDays("wakare_limit_koibito"),spouseDays=getDays("wakare_limit_haiguu");
assert.deepEqual([loverDays,spouseDays],[10,30]);
assert.ok(original.includes("$now_time - $cn_yobi1 > $wakare_time * 60 * 60 * 24"));
assert.match(original,/#\s*&news_kiroku\("別れ","\$cn_name1さんと\$cn_name2さんが別れました。"\);/);
assert.ok(original.includes('&kekkon_id_sakujo($cn_name1);'));
const cleanup=original.split("sub kekkon_id_sakujo {")[1].split("#############")[0];
assert.match(cleanup,/&news_kiroku\("別れ","\$cn_name1さんと\$cn_name2さんが別れました。"\);/);
test("V54 original expiry news exact boundaries, lover silent, spouse one news, receipt rollback and historical replay",async()=>{
 let srv=await start("multi"),dir=srv.directory;
 try{
  const [a,b,c,d]=await actors(srv),all=[a,b,c,d],call=(who,path,data)=>api(srv.url,path,data,who.cookie),family=(who,data)=>call(who,"family/action",data);
  inspect(dir,db=>db.prepare("UPDATE characters SET stats_json=?").run(JSON.stringify({...defaultStats(),love:200})),true);
  for(const [i,who] of all.entries())assert.equal((await family(who,{action:"register",input:{comment:"逾期"+i},requestId:"v54_profile_"+i})).status,200);
  const inviteAccept=async(sender,recipient,target,kind,key)=>{
   const inv=await family(sender,{action:"invite",kind,target,message:"邀請",requestId:"v54_invite_"+key});assert.equal(inv.status,200,JSON.stringify(inv.result));
   const accepted=await family(recipient,{action:"accept",inviteId:inv.result.familyResult.inviteId,message:"同意",requestId:"v54_accept_"+key});assert.equal(accepted.status,200,JSON.stringify(accepted.result));return accepted.result.familyResult.relationId;
  };
  const loverId=await inviteAccept(a,b,2,"lover","lover");
  const spouseId=await inviteAccept(c,d,4,"lover","spouse_lover");
  const mem=Math.max(rules.marriageEach,Math.ceil(rules.marriageTotal/5));
  inspect(dir,db=>db.prepare("UPDATE family_relations SET memories_json=? WHERE id=?").run(JSON.stringify(Array(5).fill(mem)),spouseId),true);
  assert.equal(await inviteAccept(c,d,4,"spouse","spouse"),spouseId);
  const snap=()=>inspect(dir,db=>Object.fromEntries(["family_relations","family_spouses","family_receipts","town_news"].map(t=>[t,db.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()])));
  const feed=async who=>{const r=await call(who,"town/news");assert.equal(r.status,200,JSON.stringify(r.result));return r.result.news;};
  const initial=await feed(a);assert.deepEqual(initial.map(n=>n.category),["結婚","恋人","恋人"]);
  const next=snap().family_relations;assert.equal(next.length,2);
  const tL=next.find(r=>r.id===loverId).next_date*1000+loverDays*day;
  const tS=next.find(r=>r.id===spouseId).next_date*1000+spouseDays*day;
  const renew=async time=>{clock(srv,time);for(const [i,who] of all.entries()){const login=await api(srv.url,"login",{username:"v54_actor_"+(i+1),password:"v54-password-"+(i+1)});assert.equal(login.status,200,JSON.stringify(login.result));assert.ok(login.cookie);who.cookie=login.cookie;}};
  const rank=async id=>{const r=await family(a,{action:"rank-couples",requestId:id});assert.equal(r.status,200,JSON.stringify(r.result));return r.result.familyResult;};
  await renew(tL);const edgeL=await rank("v54_lover_edge");assert.equal(edgeL.couples.length,2);assert.deepEqual(await feed(a),initial);
  clock(srv,tL+1000);const passive=snap();assert.equal((await call(b,"family/overview")).status,200);assert.deepEqual(await feed(b),initial);assert.deepEqual(snap(),passive);
  const loverRemoved=await rank("v54_lover_expire");assert.equal(loverRemoved.couples.length,1);assert.deepEqual(snap().family_relations.map(r=>r.id),[spouseId]);assert.equal(snap().family_spouses.length,2);assert.deepEqual(await feed(a),initial);
  await renew(tS);const edgeS=await rank("v54_spouse_edge");assert.equal(edgeS.couples.length,1);assert.deepEqual(await feed(c),initial);
  clock(srv,tS+1000);const before=snap();assert.equal((await call(d,"family/overview")).status,200);assert.deepEqual(await feed(d),initial);assert.deepEqual(snap(),before);
  assert.deepEqual(await rank("v54_lover_expire"),{...loverRemoved,replayed:true});assert.deepEqual(snap(),before);
  inspect(dir,db=>db.exec("CREATE TRIGGER v54_fault BEFORE INSERT ON family_receipts BEGIN SELECT RAISE(ABORT,'v54 expiry receipt fault'); END;"),true);
  try{const failed=await family(a,{action:"rank-couples",requestId:"v54_spouse_expire"});assert.equal(failed.status,400);assert.match(failed.result.error,/v54 expiry receipt fault/);assert.deepEqual(snap(),before);}finally{inspect(dir,db=>db.exec("DROP TRIGGER v54_fault"),true);}
  const spouseRemoved=await rank("v54_spouse_expire");assert.equal(spouseRemoved.couples.length,0);const after=snap();assert.deepEqual(after.family_relations,[]);assert.deepEqual(after.family_spouses,[]);
  const news=await feed(a);assert.equal(news.length,initial.length+1);assert.equal(news[0].category,"別れ");assert.equal(news[0].originalMessage,"逾期居民4さんと逾期居民3さんが別れました。");assert.deepEqual(news.slice(1),initial);
  for(const who of all)assert.deepEqual(await feed(who),news);
  assert.deepEqual(await rank("v54_spouse_expire"),{...spouseRemoved,replayed:true});assert.deepEqual(snap(),after);
  await srv.stop({preserveData:true});srv=await start("multi",null,dir);assert.deepEqual(await feed(b),news);assert.deepEqual(await rank("v54_spouse_expire"),{...spouseRemoved,replayed:true});assert.deepEqual(snap(),after);
  console.log("V54_EXPIRY_NEWS "+JSON.stringify({actualHTTP:true,loverSilent:true,spouseOnce:true,strictBoundary:true,passiveRead:true,rollback:true,replay:true,restart:true,controlled:true,human:false}));
 }finally{await srv.stop();}
});
