// V122 independent actual HTTP, SQLite read-only oracle. Controlled initial clock/RNG, no data injection.
import test from "node:test";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {DatabaseSync} from "node:sqlite";
const cwd=fileURLToPath(new URL("..",import.meta.url));
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const stats=Object.fromEntries("kokugo suugaku rika syakai eigo ongaku bijutu looks tairyoku kenkou speed power wanryoku kyakuryoku love unique etti".split(" ").map(k=>[k,20]));
const fixed=Date.parse("2026-12-05T04:00:00Z"), password="v122-local-fixture-password";
async function start(dir){
 const child=spawn(process.execPath,["--import","data:text/javascript,"+encodeURIComponent("Date.now=()=>"+fixed+";Math.random=()=>0.5;"),"src/server.mjs"],{cwd,env:{...process.env,HOST:"127.0.0.1",PORT:"0",GAME_MODE:"multi",GAME_TIMEZONE:"Asia/Taipei",DATA_DIR:dir}});
 let out="",err="";child.stdout.on("data",x=>out+=x);child.stderr.on("data",x=>err+=x);
 const stop=async()=>{if(child.exitCode===null&&child.signalCode===null){const p=once(child,"exit");child.kill();await p;}};
 try{for(let i=0;i<200;i++){const url=out.match(/^TOWN Web \[multi\] (http:\/\/127\.0\.0\.1:[1-9]\d*)/m)?.[1];if(url)return {url,stop};if(child.exitCode!==null)break;await delay(100);}throw Error("startup "+out+err);}catch(e){await stop();throw e;}
}
async function api(s,actor,route,body,status=200){
 const headers={};if(actor?.cookie)headers.Cookie=actor.cookie;if(body!==undefined)headers["Content-Type"]="application/json";
 const res=await fetch(s.url+"/api/"+route,{method:body===undefined?"GET":"POST",headers,body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
 const value=await res.json();assert.equal(res.status,status,route+" "+JSON.stringify(value.error??""));
 const cookie=res.headers.get("set-cookie");if(cookie&&actor)actor.cookie=cookie.split(";")[0];return value;
}
function rows(dir){const d=new DatabaseSync(join(dir,"multi.sqlite"),{readOnly:true});try{assert.deepEqual(d.prepare("PRAGMA foreign_key_check").all(),[]);return d.prepare("SELECT name,town_id,job_id,job_work_count,money,bank FROM characters ORDER BY name").all().map(x=>({...x}));}finally{d.close();}}
function checkJob(state,row){
 const c=state.character, j=state.jobs.find(x=>x.key===c.jobId);assert.ok(j);assert.equal(row.job_id,c.jobId);assert.equal(row.job_work_count,c.jobWorkCount);assert.equal(row.money,c.money);assert.equal(row.bank,c.bank);
 const expected={key:j.key,name:j.name,salary:j.salary,payEvery:j.payEvery,workProgress:row.job_work_count%j.payEvery,worksUntilPayday:j.payEvery-row.job_work_count%j.payEvery};
 assert.deepEqual(state.currentJob,expected);assert.deepEqual(Object.keys(state.currentJob),Object.keys(expected));return expected;
}
test("V122 M51 actual 53 accounts, sorted 50 limit, cross-town movement, job projection and restart",{timeout:180000},async()=>{
 const dir=mkdtempSync(join(tmpdir(),"town-v122-m51-"));let s;
 const actor=i=>({username:"v122user"+String(i).padStart(2,"0"),name:i===52?"V122Owner":"V122R"+String(i).padStart(2,"0")});
 const peers=Array.from({length:53},(_,i)=>actor(i)),owner=peers[52];
 const expected=(a,town=0)=>peers.filter(x=>x!==a&&(x.town??0)===town).map(x=>x.name).sort().slice(0,50);
 try{
 s=await start(dir);
 for(const a of [...peers].reverse()){
  const empty=await api(s,a,"register",{username:a.username,password});assert.equal(empty.user.username,a.username);assert.equal(empty.character,null);assert.deepEqual(empty.residents,[]);assert.equal(empty.currentJob,null);
  const created=await api(s,a,"character",{name:a.name,gender:"other",stats});assert.equal(created.character.name,a.name);assert.equal(created.character.townId,0);
 }
 const initial=await api(s,owner,"state");assert.deepEqual(initial.residents,expected(owner));assert.equal(initial.residents.length,50);assert.equal(rows(dir).length,53);
 const before=checkJob(initial,rows(dir).find(x=>x.name===owner.name));assert.equal(before.workProgress,0);
 const moved=await api(s,peers[0],"move",{townId:1});peers[0].town=1;assert.equal(moved.character.townId,1);assert.equal(moved.travelResult.fare,950);assert.deepEqual(moved.residents,[]);
 const shifted=await api(s,owner,"state");assert.deepEqual(shifted.residents,expected(owner));assert.equal(shifted.residents.at(-1),"V122R50");
 const other=await api(s,peers[1],"state");assert.deepEqual(other.residents,expected(peers[1]));
 const worked=await api(s,owner,"work",{});const job=checkJob(worked,rows(dir).find(x=>x.name===owner.name));assert.equal(worked.character.jobWorkCount,1);assert.equal(job.workProgress,worked.result.pending);assert.equal(job.worksUntilPayday,worked.result.worksUntilPayday);
 const otherAfter=await api(s,peers[1],"state");assert.equal(otherAfter.character.jobWorkCount,0);assert.equal(otherAfter.character.money,other.character.money);assert.equal(otherAfter.character.bank,other.character.bank);
 const anon=await api(s,null,"state");assert.equal(anon.user,null);assert.equal(anon.character,null);assert.deepEqual(anon.residents,[]);assert.equal(anon.currentJob,null);await api(s,null,"work",{},401);
 const dbBefore=rows(dir);await s.stop();s=await start(dir);
 owner.cookie=undefined;const logged=await api(s,owner,"login",{username:owner.username,password});assert.deepEqual(logged.residents,expected(owner));assert.deepEqual(checkJob(logged,rows(dir).find(x=>x.name===owner.name)),job);assert.deepEqual(rows(dir),dbBefore);
 console.log("V122_M51 "+JSON.stringify({accounts:53,initial:initial.residents,afterMove:shifted.residents,other:other.residents,jobBefore:before,jobAfter:job,foreignTown:1,foreignTownResidents:moved.residents,anon:true,restart:true,controlledClockRng:true,noDbInjection:true,human:false}));
 }finally{if(s)await s.stop();rmSync(dir,{recursive:true,force:true});}
});
