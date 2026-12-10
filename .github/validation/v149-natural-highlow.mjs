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
test("V149 natural High/Low: one continuous legal world, four scheduled opportunities, natural tie and restart evidence",{timeout:2040000},async()=>{
  const directory=mkdtempSync(join(tmpdir(),"town-v149-natural-"));let srv=null;
  const rounds=[];let polls=0,restarts=0;
  try{
    srv=await start(directory);
    const fresh=await ok(srv,"state");assert.equal(fresh.character,null);assert.equal(fresh.gameTimeOffsetMs,0);
    await ok(srv,"character",{name:"自然長程居民",gender:"other",stats});
    await ok(srv,"solo/map/starter",{});
    await ok(srv,"job/payment",{payment:"bank"});
    const worked=await ok(srv,"work",{});assert.equal(worked.result.paid,1000);assets(worked);
    let s=await ok(srv,"state");
    assert.equal(s.arcadeHighLow.available,true);assert.equal(s.arcadeHighLow.previousCard,null);assert.deepEqual(s.arcadeHighLow.recentCards,[1]);
    const wallStart=performance.now();
    for(let i=0;i<4;i++){
      if(i>0){
        const ready=s.arcadeHighLow.readyAt,waitStart=performance.now();
        while(s.gameTimeMs<ready&&performance.now()-waitStart<650000){
          await pause(Math.min(20000,Math.max(250,ready-s.gameTimeMs+250)));
          s=await ok(srv,"state");polls++;assets(s);
        }
        assert.ok(s.gameTimeMs>=ready);assert.ok(performance.now()-wallStart>=i*598000);
      }
      if(s.character.money<s.arcadeHighLow.stake){
        console.log("V149_NATURAL_FUNDS_LIMIT "+JSON.stringify({i,money:s.character.money,stake:s.arcadeHighLow.stake}));
        break;
      }
      const guess=s.arcadeHighLow.previousCard!==null&&s.arcadeHighLow.previousCard>=3?"low":"hi";
      const payload={guess,requestId:"v149_highlow_round_"+i};
      const after=await ok(srv,"arcade/highlow/play",payload);
      const d=checkRound(s,after,guess);
      if(i===0){assert.equal(d.won,true);assert.equal(d.tie,false);}
      rounds.push(d);assert.equal(after.arcadeHighLow.history.length,i+1);
      if(i>0)assert.ok(d.playedAt-rounds[i-1].playedAt>=600000);
      await stop(srv);srv=null;srv=await start(directory);restarts++;
      s=await ok(srv,"state");assert.deepEqual(s.arcadeHighLow,after.arcadeHighLow);
      assert.equal(s.character.money,after.character.money);assert.equal(s.character.bank,after.character.bank);assets(s);
      const replay=await ok(srv,"arcade/highlow/play",payload);
      assert.equal(replay.arcadeHighLowResult.replayed,true);assert.equal(replay.character.money,s.character.money);
      assert.deepEqual(replay.arcadeHighLow,s.arcadeHighLow);
      assert.equal((await request(srv,"arcade/highlow/play",{guess,requestId:"v149_highlow_early_"+i})).status,400);
      console.log("V149_NATURAL_ROUND "+JSON.stringify({i,round:d,wallElapsedMs:Math.round(performance.now()-wallStart),restarts,polls,human:false}));
    }
    assert.ok(rounds.length>=1);
    console.log("V149_NATURAL_HIGHLOW "+JSON.stringify({human:false,fixture:false,clockInjection:false,rngInjection:false,fastForward:false,wallElapsedMs:Math.round(performance.now()-wallStart),polls,planned:4,opportunities:rounds.length,tieEligible:rounds.filter(d=>d.previousCard!==null).length,ties:rounds.filter(d=>d.tie).length,rounds,salary:worked.result.paid,restarts,replay:true,assessmentBase:s.bankTax.assessmentBase,fundsLimited:rounds.length<4}));
  }finally{await stop(srv);rmSync(directory,{recursive:true,force:true});}
});
