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
test("V157 fixed natural multi six-race series: two accounts, native RNG, real cadence, lock, ranking, receipts and restart",{timeout:1200000},async()=>{
  const dir=mkdtempSync(join(tmpdir(),"town-v157-horse-multi-"));let s;
  const names=["自然競馬甲","自然競馬乙"],tickets=Object.freeze([1,1,0,0,0,0]),pairs=3,cost=1000,records=[];
  const spent=[0,0],won=[0,0],initialCash=[],initialBank=[],cookies=[];
  const wall=performance.now();
  try{
    s=await start("multi",dir);
    for(let a=0;a<2;a++){
      const reg=await req(s,"register",{username:"v157horse_"+a,password:"v157-isolated-test-"+a});
      assert.equal(reg.status,200);assert.ok(reg.cookie);cookies.push(reg.cookie);
      const created=await ok(s,"character",{name:names[a],gender:"other",stats},cookies[a]);
      initialCash.push(created.character.money);initialBank.push(created.character.bank);
      assert.ok(initialCash[a]>=pairs*cost);
      assert.equal(created.horseRace.available,false);
    }
    // Controlled administrator map only; no clock, balance, RNG or race edits.
    const db=new DatabaseSync(join(dir,"multi.sqlite"));
    try{const {storeTownMap}=await import(pathToFileURL(join(root,"src/town-storage.mjs")).href);const tiles=Array(192).fill("");tiles[0]="競馬";storeTownMap(db,0,{tiles},"web-edited");}finally{db.close();}
    console.log("V157_HORSE_PLAN "+JSON.stringify({pairs,opportunities:pairs*2,order:[0,1,0,1,0,1],tickets,cost,initialCash,initialBank,controlledAdminMap:true,clockInjection:false,rngInjection:false,fundsInjection:false,raceInjection:false,worldSelection:false,realRoundWaitMs:3050,human:false}));
    async function states(){
      return Promise.all(cookies.map(c=>ok(s,"state",undefined,c)));
    }
    function balances(ss){
      ss.forEach((v,a)=>{
        assert.equal(v.character.money,initialCash[a]-spent[a]+won[a]);
        assert.equal(v.character.bank,initialBank[a]);
      });
    }
    function rankings(ss){
      assert.deepEqual(ss[0].horseRace.rankings,ss[1].horseRace.rankings);
      const r=ss[0].horseRace.rankings;
      assert.equal(r.length,spent.filter(x=>x>0).length);
      for(let a=0;a<2;a++){
        const row=r.find(x=>x.name===names[a]);
        if(!spent[a])assert.equal(row,undefined);
        else{assert.ok(row);assert.equal(row.spent,spent[a]);assert.equal(row.won,won[a]);assert.equal(row.profit,won[a]-spent[a]);}
      }
    }
    for(let pair=0;pair<pairs;pair++){
      const before=await states();balances(before);rankings(before);
      before.forEach(v=>{assert.equal(v.horseRace.available,true);assert.equal(v.horseRace.active,null);});
      const quotes=[];
      for(let a=0;a<2;a++){
        const q=(await ok(s,"horse-race/quote",{requestId:"v157_quote_"+pair+"_"+a},cookies[a])).horseRaceResult;
        card(q);quotes.push(q);
      }
      assert.notEqual(quotes[0].id,quotes[1].id);
      for(let a=0;a<2;a++){
        const other=1-a, id="v157_"+pair+"_"+a;
        const p={raceId:quotes[a].id,tickets:[...tickets],requestId:id+"_start"};
        const prior=await states();balances(prior);rankings(prior);
        const st=await ok(s,"horse-race/start",p,cookies[a]);initial(quotes[a],st.horseRaceResult,p.tickets);
        assert.equal(st.character.money,prior[a].character.money-cost);
        const replay=await ok(s,"horse-race/start",p,cookies[a]);
        assert.equal(replay.horseRaceResult.replayed,true);assert.equal(replay.character.money,st.character.money);
        assert.equal((await req(s,"horse-race/step",{raceId:p.raceId,expectedTurn:0,requestId:id+"_foreign"},cookies[other])).status,400);
        if(a===0){
          const reject=await req(s,"horse-race/start",{raceId:quotes[1].id,tickets:[...tickets],requestId:id+"_locked"},cookies[1]);
          assert.equal(reject.status,400);assert.match(reject.data.error,/已有競馬賽事/);
        }
        const during=await states();
        assert.equal(during[other].character.money,prior[other].character.money);
        assert.deepEqual(during[other].horseRace.latest,prior[other].horseRace.latest);
        assert.equal(during[other].horseRace.active,null);assert.equal(during[other].horseRace.busy,true);
        const roundStart=performance.now(),end=await finish(s,st.horseRaceResult,id+"_step",cookies[a]);
        const race=end.horseRaceResult,elapsedMs=Math.round(performance.now()-roundStart);
        assert.ok(elapsedMs>=race.turn*3000);
        spent[a]+=cost;won[a]+=race.payout;
        const after=await states();balances(after);rankings(after);
        after.forEach(v=>{assert.equal(v.horseRace.active,null);assert.equal(v.horseRace.busy,false);});
        assert.deepEqual(after[other].horseRace.latest,prior[other].horseRace.latest);
        const rec={pair:pair+1,account:a,card:quotes[a].card,tickets,race,elapsedMs,spent:[...spent],won:[...won],cash:after.map(v=>v.character.money)};
        records.push(rec);console.log("V157_HORSE_OPPORTUNITY "+JSON.stringify(rec));
      }
    }
    const before=await states();await stop(s);s=null;s=await start("multi",dir);
    const after=await states();balances(after);rankings(after);
    after.forEach((v,a)=>{assert.deepEqual(v.horseRace.latest,before[a].horseRace.latest);assert.deepEqual(v.horseRace.rankings,before[a].horseRace.rankings);});
    const positive=records.filter(x=>x.race.payout>0).length;
    console.log("V157_HORSE_SERIES "+JSON.stringify({planned:pairs*2,completed:records.length,positive,positiveByAccount:[0,1].map(a=>records.filter(x=>x.account===a&&x.race.payout>0).length),positivePayoutWitness:positive>0,spent,won,net:won.map((v,a)=>v-spent[a]),cashBefore:initialCash,cashAfter:after.map(v=>v.character.money),bankUnchanged:true,wallElapsedMs:Math.round(performance.now()-wall),restarts:1,accounts:2,controlledAdminMap:true,clockInjection:false,rngInjection:false,fundsInjection:false,raceInjection:false,worldSelection:false,human:false,actualHTTP:true,actualChrome:false}));
  }finally{await stop(s);rmSync(dir,{recursive:true,force:true});}
});
