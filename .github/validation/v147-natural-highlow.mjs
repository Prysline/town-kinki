import test from "node:test";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {once} from "node:events";
import {performance} from "node:perf_hooks";

const root=process.env.TOWN_TARGET_WEB;
assert.ok(root,"Exact target web directory required");
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const stats=Object.fromEntries(["kokugo","suugaku","rika","syakai","eigo","ongaku","bijutu","looks","tairyoku","kenkou","speed","power","wanryoku","kyakuryoku","love","unique","etti"].map(k=>[k,20]));

async function start(directory){
  const child=spawn(process.execPath,["src/server.mjs"],{cwd:root,env:{...process.env,HOST:"127.0.0.1",PORT:"0",GAME_MODE:"solo",DATA_DIR:directory}});
  let output="",errors="";
  child.stdout.on("data",x=>output+=x);
  child.stderr.on("data",x=>errors+=x);
  for(let i=0;i<100;i++){
    if(child.exitCode!==null)break;
    const url=output.match(/^TOWN Web \[solo\] (http:\/\/127\.0\.0\.1:[1-9]\d*)\r?\n/m)?.[1];
    if(url){
      try{if((await fetch(url+"/api/state",{signal:AbortSignal.timeout(500)})).ok)return {child,url};}catch{}
    }
    await pause(100);
  }
  child.kill();
  throw new Error("Server startup: "+output+errors);
}
async function stop(srv){
  if(!srv||srv.child.exitCode!==null||srv.child.signalCode!==null)return;
  const exited=once(srv.child,"exit");
  srv.child.kill();
  await exited;
}
async function request(srv,route,body){
  const r=await fetch(srv.url+"/api/"+route,{method:body===undefined?"GET":"POST",headers:body===undefined?{}:{"Content-Type":"application/json"},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
  return {status:r.status,data:await r.json()};
}
async function ok(srv,route,body){
  const r=await request(srv,route,body);
  assert.equal(r.status,200,route+": "+JSON.stringify(r.data));
  return r.data;
}
function assets(s){
  assert.equal(s.gameTimeOffsetMs,0,"No artificial game-clock offset");
  assert.equal(s.bankTax.assessmentBase,s.character.money+s.character.bank,"No loan or term deposit in this fresh legal flow");
}
function checkRound(before,after,guess){
  const d=after.arcadeHighLowResult,table=before.arcadeHighLow;
  assert.equal(d.previousCard,table.previousCard);
  assert.equal(d.cardsBefore,table.cardCount);
  assert.equal(d.stake,table.cardCount*10000);
  assert.ok(Number.isInteger(d.drawnCard)&&d.drawnCard>=1&&d.drawnCard<=5);
  const compare=table.previousCard??0,tie=d.drawnCard===compare;
  const won=tie||(guess==="hi"?d.drawnCard>compare:d.drawnCard<compare);
  assert.equal(d.tie,tie);assert.equal(d.won,won);
  assert.equal(d.delta,won?d.stake*(tie?2:1):-d.stake);
  assert.equal(d.cardsAfter,won?d.cardsBefore+1:1);
  assert.equal(after.character.money,before.character.money+d.delta);
  assert.equal(after.character.bank,before.character.bank);
  assert.equal(after.arcadeHighLow.previousCard,d.drawnCard);
  assert.equal(after.arcadeHighLow.cardCount,d.cardsAfter);
  assert.deepEqual(after.arcadeHighLow.recentCards,won?[...table.recentCards,d.drawnCard]:[d.drawnCard]);
  assert.equal(after.arcadeHighLow.readyAt,d.playedAt+600000);
  assets(after);return d;
}
test("V147 natural High/Low: fresh player, actual ten-minute cooldown, shared table chain and restart",{timeout:735000},async()=>{
  const directory=mkdtempSync(join(tmpdir(),"town-v147-natural-"));let srv=null;
  try{
    srv=await start(directory);
    const fresh=await ok(srv,"state");assert.equal(fresh.character,null);
    assert.equal(fresh.gameTimeOffsetMs,0);
    await ok(srv,"character",{name:"自然牌桌居民",gender:"other",stats});
    await ok(srv,"solo/map/starter",{});
    await ok(srv,"job/payment",{payment:"bank"});
    const worked=await ok(srv,"work",{});assert.equal(worked.result.paid,1000);assets(worked);
    const before=await ok(srv,"state");
    assert.equal(before.arcadeHighLow.available,true);
    assert.equal(before.arcadeHighLow.previousCard,null);
    assert.deepEqual(before.arcadeHighLow.recentCards,[1]);
    const payload={guess:"hi",requestId:"v147_highlow_first"};
    const wallStart=performance.now(),first=await ok(srv,"arcade/highlow/play",payload);
    const d1=checkRound(before,first,"hi");assert.equal(d1.won,true);assert.equal(d1.tie,false);
    const ready=first.arcadeHighLow.readyAt;
    await stop(srv);srv=null;srv=await start(directory);
    let s=await ok(srv,"state");
    assert.deepEqual(s.arcadeHighLow,first.arcadeHighLow);
    assert.equal(s.character.money,first.character.money);
    const replay=await ok(srv,"arcade/highlow/play",payload);
    assert.equal(replay.arcadeHighLowResult.replayed,true);assert.equal(replay.character.money,s.character.money);
    assert.equal((await request(srv,"arcade/highlow/play",{guess:"low",requestId:"v147_highlow_early"})).status,400);
    let polls=0;
    while(s.gameTimeMs<ready&&performance.now()-wallStart<650000){
      await pause(Math.min(20000,Math.max(250,ready-s.gameTimeMs+250)));
      s=await ok(srv,"state");polls++;assert.equal(s.gameTimeOffsetMs,0);
    }
    const elapsed=Math.round(performance.now()-wallStart);
    assert.ok(s.gameTimeMs>=ready);assert.ok(elapsed>=598000);
    const second=await ok(srv,"arcade/highlow/play",{guess:"low",requestId:"v147_highlow_second"});
    const d2=checkRound(s,second,"low");
    assert.equal(second.arcadeHighLow.history.length,2);
    await stop(srv);srv=null;srv=await start(directory);
    const saved=await ok(srv,"state");
    assert.deepEqual(saved.arcadeHighLow,second.arcadeHighLow);
    assert.equal(saved.character.money,second.character.money);assert.equal(saved.character.bank,second.character.bank);assets(saved);
    console.log("V147_NATURAL_HIGHLOW "+JSON.stringify({human:false,fixture:false,clockInjection:false,rngInjection:false,fastForward:false,wallElapsedMs:elapsed,polls,opportunities:2,rounds:[d1,d2],salary:worked.result.paid,restarts:2,replay:true,assessmentBase:saved.bankTax.assessmentBase}));
  }finally{await stop(srv);rmSync(directory,{recursive:true,force:true});}
});
