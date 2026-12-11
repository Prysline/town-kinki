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
    await pause(3050); // real wall-time cadence, no game clock adjustment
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
test("V154 natural solo six-race series: fixed opportunities, positive-payout witness if naturally achieved, real round cadence",{timeout:1200000},async()=>{
  const dir=mkdtempSync(join(tmpdir(),"town-v154-horse-series-"));let s;
  const results=[];let spent=0,won=0;
  const tickets=Object.freeze([1,1,0,0,0,0]),opportunities=6,cost=1000;
  const wall=performance.now();
  try{
    s=await start("solo",dir);
    const fresh=await ok(s,"state");assert.equal(fresh.character,null);assert.equal(fresh.gameTimeOffsetMs,0);
    const created=await ok(s,"character",{name:"自然競馬六場居民",gender:"other",stats});assert.equal(created.horseRace.available,false);
    const map=await ok(s,"map/tile",{row:0,column:0,symbol:"競馬"});assert.equal(map.horseRace.available,true);
    const initialCash=map.character.money,initialBank=map.character.bank;
    assert.ok(initialCash>=opportunities*cost);
    console.log("V154_HORSE_PLAN "+JSON.stringify({opportunities,tickets,maximumSpend:opportunities*cost,initialCash,initialBank,realRoundWaitMs:3050,human:false,clockInjection:false,rngInjection:false,fundsInjection:false,worldSelection:false}));
    for(let i=0;i<opportunities;i++){
      const id="v154_horse_"+i,before=await ok(s,"state");
      assert.equal(before.gameTimeOffsetMs,0);assert.equal(before.character.money,initialCash-spent+won);assert.equal(before.character.bank,initialBank);
      assert.equal(before.horseRace.active,null);
      const q=(await ok(s,"horse-race/quote",{requestId:id+"_quote"})).horseRaceResult;card(q);
      const p={raceId:q.id,tickets:[...tickets],requestId:id+"_start"};
      const st=await ok(s,"horse-race/start",p);initial(q,st.horseRaceResult,p.tickets);
      assert.equal(st.character.money,before.character.money-cost);
      const replay=await ok(s,"horse-race/start",p);assert.equal(replay.horseRaceResult.replayed,true);assert.equal(replay.character.money,st.character.money);
      const roundStart=performance.now(),terminal=await finish(s,st.horseRaceResult,id+"_step");
      const race=terminal.horseRaceResult,elapsedMs=Math.round(performance.now()-roundStart);
      assert.ok(elapsedMs>=race.turn*3000,JSON.stringify({elapsedMs,turns:race.turn}));
      spent+=cost;won+=race.payout;
      assert.equal(terminal.character.money,initialCash-spent+won);assert.equal(terminal.character.bank,initialBank);
      assert.equal(terminal.horseRace.rankings.length,1);assert.equal(terminal.horseRace.rankings[0].spent,spent);assert.equal(terminal.horseRace.rankings[0].won,won);assert.equal(terminal.horseRace.rankings[0].profit,won-spent);
      const record={opportunity:i+1,card:q.card,tickets,race,elapsedMs,spent,won,cash:terminal.character.money,bank:terminal.character.bank};results.push(record);
      console.log("V154_HORSE_OPPORTUNITY "+JSON.stringify(record));
    }
    const beforeRestart=await ok(s,"state");
    await stop(s);s=null;s=await start("solo",dir);
    const end=await ok(s,"state");assert.equal(end.gameTimeOffsetMs,0);assert.deepEqual(end.horseRace.latest,beforeRestart.horseRace.latest);assert.deepEqual(end.horseRace.rankings,beforeRestart.horseRace.rankings);
    assert.equal(end.character.money,initialCash-spent+won);assert.equal(end.character.bank,initialBank);
    const positive=results.filter(x=>x.race.payout>0).length;
    console.log("V154_HORSE_SERIES "+JSON.stringify({planned:opportunities,completed:results.length,positive,positivePayoutWitness:positive>0,spent,won,net:won-spent,cashBefore:initialCash,cashAfter:end.character.money,bankUnchanged:true,wallElapsedMs:Math.round(performance.now()-wall),restarts:1,human:false,clockInjection:false,rngInjection:false,fundsInjection:false,worldSelection:false,actualHTTP:true,actualChrome:false}));
  }finally{await stop(s);rmSync(dir,{recursive:true,force:true});}
});
