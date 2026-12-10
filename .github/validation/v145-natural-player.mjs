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
function checkDice(before,after,guess){
  const d=after.arcadeDiceResult;
  assert.ok(Number.isInteger(d.dieOne)&&d.dieOne>=1&&d.dieOne<=6);
  assert.ok(Number.isInteger(d.dieTwo)&&d.dieTwo>=1&&d.dieTwo<=6);
  assert.equal(d.total,d.dieOne+d.dieTwo);
  assert.equal(d.won,(d.total%2===0)===(guess==="even"));
  assert.equal(d.delta,d.won?10000:-10000);
  assert.equal(after.character.money,before.character.money+d.delta);
  assert.equal(after.character.bank,before.character.bank);
  assert.equal(after.arcadeDice.readyAt,d.playedAt+300000);
  assets(after);
  return d;
}

test("V145 natural wall clock: fresh solo, earned salary, two real RNG rolls, cooldown and restart",{timeout:420000},async()=>{
  const directory=mkdtempSync(join(tmpdir(),"town-v145-natural-"));
  let srv=null;
  try{
    srv=await start(directory);
    const fresh=await ok(srv,"state");
    assert.equal(fresh.character,null);
    assert.equal(fresh.gameTimeOffsetMs,0);
    await ok(srv,"character",{name:"自然流程居民",gender:"other",stats});
    const configured=await ok(srv,"solo/map/starter",{});
    assert.equal(configured.arcadeDice.available,true);
    await ok(srv,"job/payment",{payment:"bank"});
    const beforeWork=await ok(srv,"state");
    const worked=await ok(srv,"work",{});
    assert.equal(worked.result.paid,1000);
    assert.equal(worked.character.bank,beforeWork.character.bank+1000);
    assert.equal(worked.character.money,beforeWork.character.money);
    assets(worked);
    const before=await ok(srv,"state");
    const payload={guess:"even",stake:10000,requestId:"v145_natural_dice_1"};
    const wallStart=performance.now();
    const first=await ok(srv,"arcade/dice/play",payload);
    const d1=checkDice(before,first,"even");
    assert.equal(first.arcadeDice.history.length,1);
    const ready=first.arcadeDice.readyAt;
    await stop(srv);srv=null;
    srv=await start(directory);
    let s=await ok(srv,"state");
    assert.equal(s.character.name,"自然流程居民");
    assert.equal(s.arcadeDice.history.length,1);
    assert.equal(s.arcadeDice.readyAt,ready);
    assert.equal(s.character.bank,first.character.bank);
    assert.equal(s.character.money,first.character.money);
    const replay=await ok(srv,"arcade/dice/play",payload);
    assert.equal(replay.arcadeDiceResult.replayed,true);
    assert.equal(replay.character.money,s.character.money);
    assert.equal((await request(srv,"arcade/dice/play",{guess:"odd",stake:10000,requestId:"v145_natural_early"})).status,400);
    let polls=0;
    while(s.gameTimeMs<ready&&performance.now()-wallStart<330000){
      await pause(Math.min(15000,Math.max(250,ready-s.gameTimeMs+250)));
      s=await ok(srv,"state");polls++;
      assert.equal(s.gameTimeOffsetMs,0);
    }
    const elapsed=Math.round(performance.now()-wallStart);
    assert.ok(s.gameTimeMs>=ready,"Natural cooldown did not finish");
    assert.ok(elapsed>=298000,"Real elapsed duration, not fast-forward");
    const second=await ok(srv,"arcade/dice/play",{guess:"odd",stake:10000,requestId:"v145_natural_dice_2"});
    const d2=checkDice(s,second,"odd");
    assert.equal(second.arcadeDice.history.length,2);
    await stop(srv);srv=null;
    srv=await start(directory);
    const saved=await ok(srv,"state");
    assert.equal(saved.arcadeDice.history.length,2);
    assert.equal(saved.character.bank,second.character.bank);
    assert.equal(saved.character.money,second.character.money);
    assets(saved);
    console.log("V145_NATURAL_PLAYER "+JSON.stringify({human:false,fixture:false,clockInjection:false,rngInjection:false,fastForward:false,wallElapsedMs:elapsed,polls,opportunities:2,rolls:[{total:d1.total,won:d1.won,delta:d1.delta},{total:d2.total,won:d2.won,delta:d2.delta}],salary:worked.result.paid,restarts:2,replay:true,assessmentBase:saved.bankTax.assessmentBase}));
  }finally{await stop(srv);rmSync(directory,{recursive:true,force:true});}
});
