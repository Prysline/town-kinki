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


function withDb(srv,mode,fn){const d=new DatabaseSync(join(srv.directory,mode+".sqlite"));try{return fn(d);}finally{d.close();}}
const readReturns=(srv,mode)=>withDb(srv,mode,d=>d.prepare("SELECT COUNT(*) n FROM stock_receipts WHERE args_json=?").get('["town-return"]').n);

import {execFileSync} from "node:child_process";
const kabu=readFileSync(new URL("../../kabu.cgi",import.meta.url),"utf8");
const original=kabu.match(/if \(\$torihiki_mukou != 1 && \$in\{'command'\} eq "kau"\)\{[\s\S]*?(?=\s*#\t\t\$torihiki--;)/)[0]+"\n}";
const keys=["A","B","C","D","E"];
const p=[100,200,300,400,500];
function oracle(input,corrected=false){
  let block=original;
  if(corrected){
    // The two approved corrections only. All other Perl code is verbatim.
    block=block.replace("$kabukadD*","$kabukaD*");
    const e=block.indexOf("elsif ($in{'meigara'} eq \"Ekabu\"");
    const end=block.indexOf('if ($torihiki_mukou != 1 && $in{\'command\'} eq "uru"',e);
    assert.ok(e>=0&&end>e);
    block=block.slice(0,e)+block.slice(e,end).replaceAll("$kabukaA * $in{'kouniyu'}","$kabukaE * $in{'kouniyu'}")+block.slice(end);
  }
  const dir=mkdtempSync(join(tmpdir(),"stock-trade-"));
  try{
    mkdirSync(join(dir,"member","1"),{recursive:true});
    const init=keys.map((k,i)=>{
      const r=input.rows[i];
      return "$kabuka"+k+"="+input.prices[i]+";$kabuka_"+k+"="+r.lastBuyPrice+";$moti_"+k+"="+r.shares+";$sisan"+k+"="+r.basis+";$sisan"+k+"_0="+r.invested+";$sisan"+k+"_1="+r.recovered+";$sisan"+k+"_2="+r.net+";";
    }).join("\n");
    const program=init+'\n($money,$bank,$in{"meigara"},$in{"kouniyu"},$in{"command"},$torihiki_mukou)=@ARGV; $konu_jogen=200; $k_id=1; $kabu_f="mykabu.cgi"; sub error {die "reject";} eval { '+block+' }; if($@){print "reject";exit;} print join(",", $money,$bank,$syushi||0,'+
      keys.flatMap(k=>["$moti_"+k,"$kabuka_"+k,"$sisan"+k,"$sisan"+k+"_0","$sisan"+k+"_1","$sisan"+k+"_2"]).join(",")+');';
    const raw=execFileSync("perl",["-e",program,String(input.cash),String(input.bank),input.key+"kabu",String(input.quantity),input.action==="buy"?"kau":"uru",input.expired?"1":"0"],{cwd:dir,encoding:"utf8"});
    if(raw==="reject")return null;
    const [cash,bank,projectedNet,...fields]=raw.split(",").map(Number);
    const rows=keys.map((key,i)=>{const [shares,lastBuyPrice,basis,invested,recovered,net]=fields.slice(i*6,i*6+6);return {key,shares,lastBuyPrice,basis,invested,recovered,net};});
    return {cash,bank,rows,projectedNet};
  }finally{rmSync(dir,{recursive:true,force:true});}
}

const compact = h => ({key:h.key,shares:h.shares,lastBuyPrice:h.lastBuyPrice,basis:h.basis,invested:h.invested,recovered:h.recovered,net:h.net});
test("V114 formal stock: asymmetric D/E approved oracle, shared expiry, replay and process restart",async()=>{
 let srv=await start("solo");
 const call=(route,body)=>api(srv.url,route,body);
 const trade=body=>call("stock/access",body);
 const state=async()=>{const x=await call("state");assert.equal(x.status,200);return x.result;};
 const market=()=>withDb(srv,"solo",d=>({...d.prepare("SELECT * FROM stock_market WHERE id=1").get()}));
 const receipts=()=>withDb(srv,"solo",d=>d.prepare("SELECT COUNT(*) n FROM stock_receipts").get().n);
 const fixture=(prices,money,bank)=>withDb(srv,"solo",d=>{d.exec("PRAGMA busy_timeout=5000");assert.equal(d.prepare("UPDATE stock_market SET prices_json=? WHERE id=1").run(JSON.stringify(prices)).changes,1);assert.equal(d.prepare("UPDATE characters SET money=?,bank=?").run(money,bank).changes,1);});
 const snap=s=>({rows:s.stock.holdings.map(compact),cash:s.character.money,bank:s.character.bank,prices:s.stock.market.prices});
 try{
  assert.equal((await call("character",{name:"V114股票居民",gender:"other",stats:defaultStats()})).status,200);
  assert.deepEqual((await state()).stock.market.prices,[25000,25000,25000,25000,25000]);
  const map=await call("map/tile",{row:0,column:0,symbol:"株"});assert.equal(map.status,200);
  assert.equal(map.result.stock.available,true);
  fixture([900,200,300,400,100],399,10000);
  assert.equal((await trade({action:"open",requestId:"v114_open_01"})).status,200);
  const bad={action:"buy",key:"D",quantity:1,requestId:"v114_d_bad1"};
  const before=await state(), b=snap(before), m=market(), rc=receipts();
  assert.ok(oracle({...b,...bad},false));assert.equal(oracle({...b,...bad},true),null);
  const denied=await trade(bad);assert.equal(denied.status,400);assert.match(denied.result.error,/現金不足/);
  assert.deepEqual(snap(await state()),b);assert.equal(market().trade_count,m.trade_count+1);assert.equal(receipts(),rc+1);
  const rejectReplay=await trade(bad);assert.equal(rejectReplay.status,400);assert.match(rejectReplay.result.error,/現金不足/);assert.equal(market().trade_count,m.trade_count+1);
  fixture([900,200,300,400,100],100,99);
  const eBad={action:"buy",key:"E",quantity:1,requestId:"v114_e_bad1"};
  const be=snap(await state());assert.equal(oracle({...be,...eBad},true),null);
  const eDenied=await trade(eBad);assert.equal(eDenied.status,400);assert.match(eDenied.result.error,/存款不足/);assert.deepEqual(snap(await state()),be);
  fixture([900,200,300,400,100],100,100);
  const good={action:"buy",key:"E",quantity:1,requestId:"v114_e_good"};
  const g=snap(await state());assert.equal(oracle({...g,...good},false),null);
  const expected=oracle({...g,...good},true);assert.ok(expected);
  const buy=await trade({...good,price:1,now:0,userId:999,cash:999999});assert.equal(buy.status,200,JSON.stringify(buy.result));
  assert.deepEqual(snap(buy.result),{rows:expected.rows,cash:expected.cash,bank:expected.bank,prices:g.prices});
  assert.equal(buy.result.stockResult.record.projectedNet,expected.projectedNet);
  const count=market().trade_count;
  const dup=await trade(good);assert.equal(dup.status,200);assert.equal(dup.result.stockResult.replayed,true);assert.equal(market().trade_count,count);
  const conflict=await trade({...good,quantity:2});assert.equal(conflict.status,400);assert.equal(market().trade_count,count);
  fixture([900,200,300,400,170],1000,10000);
  const good2={action:"buy",key:"E",quantity:2,requestId:"v114_e_good2"};
  const g2=snap(await state()),ex2=oracle({...g2,...good2},true);assert.ok(ex2);
  const bought=await trade(good2);assert.equal(bought.status,200);assert.deepEqual(snap(bought.result),{rows:ex2.rows,cash:ex2.cash,bank:ex2.bank,prices:g2.prices});
  fixture([900,200,300,400,230],ex2.cash,ex2.bank);
  const sale={action:"sell",key:"E",quantity:1,requestId:"v114_e_sell1"};
  const s=snap(await state()),ex3=oracle({...s,...sale},true);assert.ok(ex3);
  const sold=await trade(sale);assert.equal(sold.status,200);assert.deepEqual(snap(sold.result),{rows:ex3.rows,cash:ex3.cash,bank:ex3.bank,prices:s.prices});
  assert.equal(sold.result.stockResult.record.projectedNet,ex3.projectedNet);
  assert.equal(sold.result.stock.holdings[4].basis,460);
  const persisted=snap(await state()), oldMarket=market(), oldReceipts=receipts();
  const dir=srv.directory;await srv.stop({preserveData:true});srv=await start("solo",null,dir);
  assert.deepEqual(snap(await state()),persisted);assert.deepEqual(market(),oldMarket);assert.equal(receipts(),oldReceipts);
  const replay=await trade(sale);assert.equal(replay.status,200);assert.equal(replay.result.stockResult.replayed,true);assert.deepEqual(snap(await state()),persisted);
  const oldCount=market().trade_count;
  withDb(srv,"solo",d=>{d.exec("PRAGMA busy_timeout=5000; UPDATE stock_market SET trade_until=1 WHERE id=1");});
  const clear=await trade({action:"clear",requestId:"v114_clear_1"});assert.equal(clear.status,200,JSON.stringify(clear.result));
  assert.equal(clear.result.stockResult.expired,true);assert.equal(clear.result.stockResult.record.amount,460);assert.equal(clear.result.character.money,persisted.cash+460);assert.equal(clear.result.character.bank,persisted.bank);
  assert.ok(clear.result.stock.holdings.every(x=>!x.shares&&!x.basis&&!x.net&&!x.invested&&!x.recovered));
  assert.equal(clear.result.stock.history.length,1);assert.equal(market().trade_count,oldCount+1);
  assert.equal(readReturns(srv,"solo"),0);
  console.log("V114_STOCK_HTTP "+JSON.stringify({controlledPrices:true,controlledFunds:true,expiryFixture:true,human:false,oracle:"frozen Perl segment plus approved D/E corrections",deniedD:denied.status,deniedE:eDenied.status,buyE:expected,partialSale:ex3,clear:clear.result.stockResult.record,processRestart:true,replay:true,returnCount:readReturns(srv,"solo")}));
 }finally{await srv.stop();}
});
