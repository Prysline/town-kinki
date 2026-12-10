import test from "node:test";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {mkdtempSync,rmSync,readFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {DatabaseSync} from "node:sqlite";
import {performance} from "node:perf_hooks";
const root=process.env.TOWN_TARGET_WEB;
assert.ok(root);
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const stats=Object.fromEntries("kokugo suugaku rika syakai eigo ongaku bijutu looks tairyoku kenkou speed power wanryoku kyakuryoku love unique etti".split(" ").map(k=>[k,20]));
const basic=readFileSync(join(root,"..","basic.cgi"),"utf8");
const names=[...basic.match(/my \(@umaname\)=\(([^\n]+)\);/)[1].matchAll(/'([^']+)'/g)].map(x=>x[1]);
const odds=[8,28,2,12,16,4,30,3,5];
assert.equal(names.length,15);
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
function card(c){assert.equal(c.card.length,6);assert.equal(new Set(c.card.map(h=>h.name)).size,6);assert.equal(new Set(c.card.map(h=>h.odds)).size,6);assert.ok(c.card.every(h=>names.includes(h.name)&&odds.includes(h.odds)));}
function initial(q,r,tickets){assert.equal(r.status,"running");assert.equal(r.cost,tickets.reduce((a,b)=>a+b,0)*500);assert.equal(r.turn,0);r.horses.forEach((h,i)=>{assert.equal(h.name,q.card[i].name);assert.equal(h.odds,q.card[i].odds);assert.equal(h.tickets,tickets[i]);assert.ok(Number.isInteger(h.distance)&&h.distance>=Math.floor(10/(1+h.odds/70))&&h.distance<=Math.ceil(70/(1+h.odds/70))-1);});}
async function finish(s,r,prefix,cookie){
  let terminal;
  for(let i=0;i<200&&r.status==="running";i++){
    const old=r,p={raceId:r.id,expectedTurn:r.turn,requestId:prefix+"_"+r.turn};
    terminal=await ok(s,"horse-race/step",p,cookie);r=terminal.horseRaceResult;
    assert.equal(r.turn,old.turn+1);
    r.horses.forEach((h,j)=>{const prev=old.horses[j];assert.equal(h.name,prev.name);assert.equal(h.odds,prev.odds);assert.equal(h.tickets,prev.tickets);assert.ok(h.distance>=prev.distance&&h.distance<=Math.min(400,prev.distance+Math.ceil(100/(1+h.odds/80))-1));});
    const finishers=r.horses.filter(h=>h.distance===400).map(h=>h.name);
    assert.deepEqual(r.finishers,finishers);
    if(finishers.length){assert.equal(r.status,"completed");assert.ok(finishers.includes(r.winner));const win=r.horses.find(h=>h.name===r.winner);assert.equal(r.payout,win.odds*win.tickets*500);const replay=await ok(s,"horse-race/step",p,cookie);assert.equal(replay.horseRaceResult.replayed,true);assert.equal(replay.character.money,terminal.character.money);}
    else{assert.equal(r.status,"running");assert.equal(r.payout,null);}
  }
  assert.equal(r.status,"completed");return terminal;
}
test("V151 natural solo horse race: legal map, native RNG, receipts, restart and ranking",{timeout:120000},async()=>{
  const dir=mkdtempSync(join(tmpdir(),"town-v151-solo-"));let s;
  try{
    s=await start("solo",dir);
    const fresh=await ok(s,"state");assert.equal(fresh.character,null);assert.equal(fresh.gameTimeOffsetMs,0);
    const created=await ok(s,"character",{name:"自然競馬居民",gender:"other",stats});assert.equal(created.horseRace.available,false);
    const m=await ok(s,"map/tile",{row:0,column:0,symbol:"競馬"});assert.equal(m.horseRace.available,true);
    const before=m.character.money;
    const q=(await ok(s,"horse-race/quote",{requestId:"v151_solo_quote"})).horseRaceResult;card(q);
    const p={raceId:q.id,tickets:[1,1,0,0,0,0],requestId:"v151_solo_start"};
    const st=await ok(s,"horse-race/start",p);initial(q,st.horseRaceResult,p.tickets);assert.equal(st.character.money,before-1000);
    await stop(s);s=null;s=await start("solo",dir);
    const saved=await ok(s,"state");assert.deepEqual(saved.horseRace.active,st.horseRace.active);assert.equal(saved.gameTimeOffsetMs,0);
    const replay=await ok(s,"horse-race/start",p);assert.equal(replay.horseRaceResult.replayed,true);assert.equal(replay.character.money,before-1000);
    const final=await finish(s,saved.horseRace.active,"v151_solo_step");
    const race=final.horseRaceResult;assert.equal(final.character.money,before-1000+race.payout);assert.equal(final.horseRace.rankings[0].spent,1000);assert.equal(final.horseRace.rankings[0].won,race.payout);
    await stop(s);s=null;s=await start("solo",dir);
    const end=await ok(s,"state");assert.deepEqual(end.horseRace.latest,final.horseRace.latest);assert.deepEqual(end.horseRace.rankings,final.horseRace.rankings);assert.equal(end.character.money,final.character.money);assert.equal(end.gameTimeOffsetMs,0);
    console.log("V151_HORSE_SOLO "+JSON.stringify({human:false,clockInjection:false,rngInjection:false,fundsInjection:false,map:"legal solo edit",card:q.card,race,rank:end.horseRace.rankings,cashBefore:before,cashAfter:end.character.money,restarts:2}));
  }finally{await stop(s);rmSync(dir,{recursive:true,force:true});}
});
test("V151 actual elapsed multi horse lock: two accounts, stale takeover rejection, replay and restart",{timeout:300000},async()=>{
  const dir=mkdtempSync(join(tmpdir(),"town-v151-multi-"));let s;
  try{
    s=await start("multi",dir);
    const ar=await req(s,"register",{username:"v151horse_a",password:"v151-test-pass-a"}),br=await req(s,"register",{username:"v151horse_b",password:"v151-test-pass-b"});
    assert.equal(ar.status,200);assert.equal(br.status,200);
    const a=ar.cookie,b=br.cookie;assert.ok(a&&b);
    await ok(s,"character",{name:"競馬甲",gender:"other",stats},a);await ok(s,"character",{name:"競馬乙",gender:"other",stats},b);
    // Administrator-controlled map only. No clock, cash, RNG or race rows are edited.
    const db=new DatabaseSync(join(dir,"multi.sqlite"));
    try{const {storeTownMap}=await import(pathToFileURL(join(root,"src/town-storage.mjs")).href);const tiles=Array(192).fill("");tiles[0]="競馬";storeTownMap(db,0,{tiles},"web-edited");}finally{db.close();}
    const qa=await ok(s,"horse-race/quote",{requestId:"v151_multi_quote"},a),qb=await ok(s,"horse-race/quote",{requestId:"v151_multi_quote"},b);
    card(qa.horseRaceResult);card(qb.horseRaceResult);
    const p={raceId:qa.horseRaceResult.id,tickets:[1,0,0,0,0,0],requestId:"v151_multi_start"};
    const wall=performance.now(),sa=await ok(s,"horse-race/start",p,a);initial(qa.horseRaceResult,sa.horseRaceResult,p.tickets);
    const invalid={raceId:qb.horseRaceResult.id,tickets:[0,0,0,0,0,0],requestId:"v151_multi_invalid"};
    assert.equal((await req(s,"horse-race/start",p,b)).status,400);
    assert.equal((await req(s,"horse-race/start",{...invalid,requestId:"v151_multi_early"},b)).status,400);
    await stop(s);s=null;s=await start("multi",dir);
    let before=await ok(s,"state",undefined,a);assert.equal(before.horseRace.active.id,p.raceId);
    let polls=0;
    while(performance.now()-wall<182000){await pause(Math.min(15000,Math.max(100,182000-(performance.now()-wall))));before=await ok(s,"state",undefined,a);assert.equal(before.horseRace.active.id,p.raceId);polls++;}
    const rejected=await req(s,"horse-race/start",invalid,b);assert.equal(rejected.status,400);assert.match(rejected.data.error,/尚未購買/);
    const afterA=await ok(s,"state",undefined,a),afterB=await ok(s,"state",undefined,b);
    assert.equal(afterA.horseRace.latest.status,"forfeited");assert.equal(afterA.horseRace.active,null);assert.equal(afterB.horseRace.busy,false);assert.equal(afterB.horseRace.latest.status,"quoted");
    assert.equal(afterA.character.money,qa.character.money-500);assert.equal(afterB.character.money,qb.character.money);assert.deepEqual(afterA.horseRace.rankings,[]);
    const bp={raceId:qb.horseRaceResult.id,tickets:[1,0,0,0,0,0],requestId:"v151_multi_later"};
    const sb=await ok(s,"horse-race/start",bp,b);initial(qb.horseRaceResult,sb.horseRaceResult,bp.tickets);
    const replay=await req(s,"horse-race/start",invalid,b);assert.equal(replay.status,400);assert.equal(replay.data.error,rejected.data.error);
    assert.equal((await ok(s,"state",undefined,b)).horseRace.active.id,bp.raceId);
    assert.equal((await req(s,"horse-race/step",{raceId:bp.raceId,expectedTurn:0,requestId:"v151_multi_otherstep"},a)).status,400);
    const terminal=await finish(s,sb.horseRaceResult,"v151_multi_step",b);
    const finalA=await ok(s,"state",undefined,a);assert.equal(finalA.character.money,afterA.character.money);assert.equal(finalA.horseRace.latest.status,"forfeited");assert.equal(terminal.horseRace.rankings.length,1);assert.equal(terminal.horseRace.rankings[0].name,"競馬乙");assert.equal(terminal.character.money,qb.character.money-500+terminal.horseRaceResult.payout);
    console.log("V151_HORSE_MULTI "+JSON.stringify({human:false,controlledAdminMap:true,clockInjection:false,rngInjection:false,fundsInjection:false,raceInjection:false,wallElapsedMs:Math.round(performance.now()-wall),polls,forfeit:afterA.horseRace.latest,completed:terminal.horseRaceResult,rank:terminal.horseRace.rankings,restarts:1,replay:true,accounts:2}));
  }finally{await stop(s);rmSync(dir,{recursive:true,force:true});}
});
