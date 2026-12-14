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
  if(!existingDirectory){writeFileSync(join(directory,"v66-clock"),String(Date.UTC(2026,11,1,4)));writeFileSync(join(directory,"v66-rng"),"[]");}
  const preload="import {readFileSync,writeFileSync} from 'node:fs';Date.now=()=>Number(readFileSync(process.env.DATA_DIR+'/v66-clock','utf8'));const real=Math.random;Math.random=function(){const stack=new Error().stack;if(stack.includes('/events.mjs')||stack.includes('/event-effects.mjs')){const path=process.env.DATA_DIR+'/v66-rng',queue=JSON.parse(readFileSync(path,'utf8'));if(!queue.length)throw Error('V66 unexpected event draw');const next=queue.shift();writeFileSync(path,JSON.stringify(queue));return next;}return real();};";
  const child=spawn(process.execPath,["--import","data:text/javascript,"+encodeURIComponent(preload),"src/server.mjs"],{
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
const clock=(srv,t)=>writeFileSync(join(srv.directory,"v66-clock"),String(t));
async function actors(srv){
 const out=[];for(const i of [1,2,3]){
  const a=await api(srv.url,"register",{username:"v66_actor_"+i,password:"v66-password-"+i});assert.equal(a.status,200);
  assert.equal((await api(srv.url,"character",{name:"事件券居民"+i,gender:i===2?"female":"male",stats:defaultStats()},a.cookie)).status,200);out.push(a);
 }return out;
}
function inspect(dir,sql,write=false){
 const db=new DatabaseSync(join(dir,"multi.sqlite"),{readOnly:!write});try{assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);return sql(db);}finally{db.close();}
}


const rng=(srv,values)=>writeFileSync(join(srv.directory,"v66-rng"),JSON.stringify(values));
const used=srv=>assert.deepEqual(JSON.parse(readFileSync(join(srv.directory,"v66-rng"),"utf8")),[]);
const original=new TextDecoder("utf-8",{fatal:true}).decode(readFileSync(resolve(root,"../command.pl")));
const mailDo=original.slice(original.indexOf("sub mail_do {"));
assert.ok(mailDo.indexOf("&gift_souhu_syori;")>=0);
assert.ok(mailDo.indexOf("&gift_souhu_syori;")<mailDo.indexOf("$kpoint -= $in{'okuru_kpoint'};"));
assert.ok(mailDo.includes("$aite_kpoint += $in{'okuru_kpoint'};"));
assert.match(source("event.pl"),/if \(\$event_rand == 30\)\s*\{\s*\$my_rand = int\(rand\(5\)\)\+1;\s*&coupon_get\(\$my_rand\);/);
const goods=source("dat_dir/syouhin.cgi").split(/\r?\n/).map(x=>x.split("<>"));
assert.equal(goods[264][1],"コーヒー");assert.equal(Number(goods[264][17])*3,1500);assert.equal(goods[264][21],"1");

const pause=delay;
function chromeExecutable(){
  for(const cmd of [process.env.CHROME_BIN,"google-chrome",
      "google-chrome-stable","chromium","chromium-browser"]
    .filter(Boolean)){
    const r=spawnSync(cmd,["--version"],{encoding:"utf8",timeout:5000});
    if(r.status===0)return cmd;
  }
  throw new Error("GitHub Runner 找不到 Chrome/Chromium；瀏覽器驗收不可假裝通過");
}
// Chrome chooses and owns its debugging port; no release-and-rebind race.
// Retry only startup, never a game action, UI assertion, or completed transaction.
async function stopChromeProcess(child){
  if(child.exitCode!==null||child.signalCode!==null||!child.pid)return;
  const done=new Promise(ok=>child.once("exit",ok));
  const signal=s=>{
    if(process.platform!=="win32"){
      try{process.kill(-child.pid,s);}catch{child.kill(s);}
    }else child.kill(s);
  };
  signal("SIGTERM");
  await Promise.race([done,pause(2500)]);
  if(child.exitCode===null&&child.signalCode===null){
    signal("SIGKILL");await Promise.race([done,pause(2500)]);
  }
}
async function openChrome(browserDataDir){
  const command=chromeExecutable();
  const diagnostics=[];
  for(let attempt=1;attempt<=2;attempt++){
    const profile=browserDataDir+"-attempt-"+attempt;
    const child=spawn(command,[
      "--headless=new","--no-sandbox","--disable-dev-shm-usage",
      "--disable-gpu","--no-first-run","--no-default-browser-check",
      "--remote-allow-origins=*","--remote-debugging-address=127.0.0.1",
      "--remote-debugging-port=0",
      "--user-data-dir="+profile,"about:blank"
    ],{stdio:["ignore","ignore","pipe"],detached:process.platform!=="win32"});
    let stderr="",spawnError=null,ws=null,lastError="";
    child.stderr.on("data",x=>{stderr=(stderr+x).slice(-8000);});
    child.on("error",e=>{spawnError=e;});
    try{
      const deadline=Date.now()+18000;
      let socketUrl=null;
      while(Date.now()<deadline){
        if(spawnError||child.exitCode!==null||child.signalCode!==null)break;
        try{
          const port=Number(readFileSync(join(profile,"DevToolsActivePort"),"utf8").split(/\r?\n/)[0]);
          if(!Number.isInteger(port)||port<1||port>65535)throw Error("DevTools port 尚未寫入");
          const response=await fetch("http://127.0.0.1:"+port+"/json/list",{signal:AbortSignal.timeout(400)});
          if(!response.ok)throw Error("DevTools HTTP "+response.status);
          const entries=await response.json();
          socketUrl=entries.find(x=>x.type==="page")?.webSocketDebuggerUrl;
          if(socketUrl)break;
          lastError="DevTools page 尚未建立";
        }catch(e){lastError=e.message;}
        await pause(100);
      }
      if(!socketUrl)throw Error("Chrome DevTools 協定頁面無法開啟："+(spawnError?.message??lastError));
      ws=new WebSocket(socketUrl);
      await new Promise((ok,fail)=>{
        const timer=setTimeout(()=>fail(Error("Chrome WebSocket 啟動逾時")),4000);
        ws.addEventListener("open",()=>{clearTimeout(timer);ok();},{once:true});
        ws.addEventListener("error",()=>{clearTimeout(timer);fail(Error("Chrome WebSocket 啟動失敗"));},{once:true});
      });
      let lastId=0;
      const pending=new Map();
      const rejectPending=message=>{
        for(const slot of pending.values()){clearTimeout(slot.timer);slot.fail(Error(message));}
        pending.clear();
      };
      ws.addEventListener("close",()=>rejectPending("Chrome CDP 連線中斷"));
      ws.addEventListener("message",event=>{
        const message=JSON.parse(event.data);
        if(!message.id)return;
        const slot=pending.get(message.id);
        if(!slot)return;
        pending.delete(message.id);clearTimeout(slot.timer);
        if(message.error)slot.fail(Error(JSON.stringify(message.error)));
        else slot.ok(message.result??{});
      });
      const send=(method,params={})=>new Promise((ok,fail)=>{
        if(ws.readyState!==WebSocket.OPEN){fail(Error("Chrome CDP 未連線："+method));return;}
        const id=++lastId;
        const timer=setTimeout(()=>{pending.delete(id);fail(Error("Chrome CDP 指令逾時："+method));},15000);
        pending.set(id,{ok,fail,timer});
        try{ws.send(JSON.stringify({id,method,params}));}
        catch(e){pending.delete(id);clearTimeout(timer);fail(e);}
      });
      if(attempt>1)console.log("Chrome startup recovered on attempt "+attempt);
      return {send,async stop(){rejectPending("Chrome 已關閉");ws.close();await stopChromeProcess(child);await pause(500);}};
    }catch(e){
      if(ws&&ws.readyState!==WebSocket.CLOSED)ws.close();
      await stopChromeProcess(child);
      const detail="attempt "+attempt+"｜"+e.message+"｜exit="+child.exitCode+"｜signal="+child.signalCode+"｜stderr="+stderr;
      diagnostics.push(detail);console.log("Chrome startup diagnostic: "+detail);
    }
  }
  throw Error("Chrome 啟動兩次皆失敗（不跳過測試）\n"+diagnostics.join("\n"));
}
async function evaluate(cdp,expression){
  const outcome=await cdp.send("Runtime.evaluate",{
    expression,awaitPromise:true,returnByValue:true,userGesture:true
  });
  if(outcome.exceptionDetails)
    throw new Error("Chrome JS 評估錯誤："+JSON.stringify(outcome.exceptionDetails));
  return outcome.result?.value;
}
async function until(cdp,expression,label){
  for(let i=0;i<80;i++){
    if(await evaluate(cdp,expression))return;
    await pause(150);
  }
  throw new Error("Chrome UI 未達指定狀態："+label);
}
async function dismiss(cdp){
  await evaluate(cdp,"(function(){const d=document.getElementById('result-dialog');if(d?.open)document.getElementById('result-dialog-close')?.click();return true;})()");
}
async function click(cdp,selector){
  await dismiss(cdp);
  // 先完成瞬間捲動，再等待前端 scroll handler 同步顯示／隱藏固定狀態列；
  // 直接在同一 JS task 捲動並取 elementFromPoint 會錯把舊遮罩狀態當成按鈕阻擋。
  let info;
  // SPA 可能在第一次捲動後又改變佈局；確認真實視窗命中點後才發送滑鼠事件。
  // 不以 HTMLElement.click() 繞過不可見或被遮住的按鈕。
  for(let attempt=0;attempt<5;attempt++){
    await evaluate(cdp,"(function(){document.querySelector("+JSON.stringify(selector)+")"+
      "?.scrollIntoView({behavior:'instant',block:'center',inline:'nearest'});return true;})()");
    await pause(200+attempt*80);
    info=await evaluate(cdp,"(function(){const e=document.querySelector("+JSON.stringify(selector)+");"+
      "if(!e)return {error:'missing'};if(e.disabled)return {error:'disabled'};"+
      "const r=e.getBoundingClientRect();"+
      "const x=r.left+r.width/2,y=r.top+r.height/2;"+
      "if(!r.width||!r.height)return {error:'zero-size'};"+
      "if(x<0||y<0||x>=innerWidth||y>=innerHeight)"+
      "return {error:'outside-viewport',x,y,viewport:[innerWidth,innerHeight]};"+
      "const point=document.elementFromPoint(x,y);if(!point||!(e===point||e.contains(point)))"+
      "return {error:'blocked',tag:point?.tagName,id:point?.id,x,y};"+
      "return {x,y};})()");
    if(!info.error||["missing","disabled","zero-size"].includes(info.error))break;
  }
  assert.ok(!info.error,"點擊 "+selector+" 受阻："+JSON.stringify(info));
  await cdp.send("Input.dispatchMouseEvent",{type:"mouseMoved",x:info.x,y:info.y});
  await cdp.send("Input.dispatchMouseEvent",{type:"mousePressed",x:info.x,y:info.y,button:"left",clickCount:1});
  await cdp.send("Input.dispatchMouseEvent",{type:"mouseReleased",x:info.x,y:info.y,button:"left",clickCount:1});
}
async function fill(cdp,selector,value){
  const result=await evaluate(cdp,"(function(){const e=document.querySelector("+JSON.stringify(selector)+");"+
    "if(!e)return false;const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;"+
    "setter.call(e,"+JSON.stringify(String(value))+");"+
    "e.dispatchEvent(new Event('input',{bubbles:true}));"+
    "e.dispatchEvent(new Event('change',{bubbles:true}));return true;})()");
  assert.ok(result,"無法填入表單："+selector);
}
// The real server commits before the test simulates a lost response. Record the
// actual UI-generated request payloads; do not synthesize a replay through HTTP.
async function loseBattleResponse(cdp,path){
  await evaluate(cdp,`(()=>{const real=window.fetch.bind(window);
    window.hRetry={lost:false,requests:[]};
    window.fetch=async(input,init)=>{
      const matches=String(input)===${JSON.stringify("/api/"+path)};
      if(matches)window.hRetry.requests.push(JSON.parse(init.body));
      const response=await real(input,init);
      if(matches&&response.ok&&!window.hRetry.lost){window.hRetry.lost=true;throw Error("H測試：交易已完成但回應遺失");}
      return response;
    };return true;})()`);
}
async function verifyBattleRetry(cdp){
  const record=await evaluate(cdp,"window.hRetry");
  assert.equal(record.lost,true);assert.equal(record.requests.length,2);
  assert.ok(record.requests[0].requestId);
  assert.deepEqual(record.requests[1],record.requests[0],"UI 重試必須沿用同一請求及參數");
}
async function browserBattleState(cdp,kind){
  return evaluate(cdp,`(async()=>{const s=await(await fetch('/api/state')).json();
    return {name:s.character.name,money:s.character.money,bank:s.character.bank,kpoint:s.character.kpoint,coupons:s.couponBalance,history:s[${JSON.stringify(kind)}].history};})()`);
}
async function viewport(cdp,width,height){
  await cdp.send("Emulation.setDeviceMetricsOverride",{
    width,height,deviceScaleFactor:1,mobile:width<=768,
    screenWidth:width,screenHeight:height
  });
  await pause(150);
  const actual=await evaluate(cdp,"({width:innerWidth,client:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth})");
  assert.equal(actual.width,width,"Chrome 視埠寬度不符");
  assert.ok(actual.scroll<=actual.client+8,
    width+"px 文件寬度溢出："+JSON.stringify(actual));
}



test("V83 actual composite mail UI: acquired gift and event coupons, cancel, fault, late response, scope, retry, restart",{timeout:240000},async()=>{
 let srv=await start("multi"),dir=srv.directory,chrome=null;
 const workspace=mkdtempSync(join(tmpdir(),"town-v83-chrome-"));
 try{
   const [a,b,c]=await actors(srv),call=(who,path,data)=>api(srv.url,path,data,who.cookie);
   const state=async who=>{const r=await call(who,"state");assert.equal(r.status,200,JSON.stringify(r.result));return r.result;};
   const sql=(fn,write=false)=>inspect(dir,fn,write);
   const snap=()=>sql(d=>({balances:d.prepare("SELECT user_id,kpoint FROM characters ORDER BY user_id").all().map(x=>x.kpoint),...Object.fromEntries(["character_coupons","character_events","retail_purchases","legacy_inventory_items","legacy_item_usage","gift_events","gift_mail_messages","private_mail_events"].map(t=>[t,d.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()]))}));
   sql(d=>{const tiles=Array(192).fill("空地");tiles[0]="ギフト屋";tiles[1]="クーポン";tiles[2]="デパ";storeTownMap(d,0,{tiles},"web-edited");d.prepare("UPDATE characters SET stats_json=?").run(JSON.stringify({...defaultStats(),love:200}));d.exec("UPDATE characters SET kpoint=CASE user_id WHEN 1 THEN 12 WHEN 2 THEN -4 ELSE 8 END");},true);
   for(const who of [a,b,c])assert.equal((await state(who)).couponBalance,0);
   assert.deepEqual(snap().legacy_inventory_items,[]);assert.deepEqual(snap().character_coupons,[]);
   for(const [i,who] of [a,b,c].entries())assert.equal((await call(who,"family/action",{action:"register",input:{comment:"複合附件"+i},requestId:"v79_profile_"+i})).status,200);
   clock(srv,t0+day);rng(srv,[0,(30-.5)/44,.999,.9,.9]);
   for(const [i,who] of [a,b,c].entries()){const r=await api(srv.url,"login",{username:"v66_actor_"+(i+1),password:"v66-password-"+(i+1)});assert.equal(r.status,200,JSON.stringify(r.result));assert.ok(r.cookie);who.cookie=r.cookie;assert.equal((await state(who)).couponBalance,i===0?5:0);}
   used(srv);const earned=snap();assert.deepEqual(earned.character_coupons.map(r=>[r.user_id,r.quantity]),[[1,5]]);assert.equal(earned.character_events[0].original_id,30);assert.deepEqual(JSON.parse(earned.character_events[0].effects_json),{coupons:5});
   const beforeBuy=await state(a);assert.ok(beforeBuy.retailAvailable.includes("depart1"));
   sql(d=>{const sku="legacy-265";const found=d.prepare("SELECT position FROM retail_stock WHERE shop='depart1' AND sku=?").get(sku);if(found)d.prepare("UPDATE retail_stock SET remaining=1 WHERE shop='depart1' AND sku=?").run(sku);else{const slot=d.prepare("SELECT position FROM retail_stock WHERE shop='depart1' ORDER BY position LIMIT 1").get();assert.ok(slot);d.prepare("UPDATE retail_stock SET sku=?,remaining=1 WHERE shop='depart1' AND position=?").run(sku,slot.position);}},true);
   const purchase={shop:"depart1",sku:"legacy-265",quantity:1,payment:"cash",requestId:"v79_buy_coffee"};
   const bought=await call(a,"retail/buy",purchase);assert.equal(bought.status,200,JSON.stringify(bought.result));assert.equal(bought.result.character.money,beforeBuy.character.money-1500);
   const owned=bought.result.giftSources.find(x=>x.name==="コーヒー"&&x.canConvert);assert.ok(owned);assert.equal(owned.quantity,1);
   const convert={sourceLine:owned.sourceLine,quantity:0,requestId:"v79_convert_coffee"};
   const converted=await call(a,"gift/convert",convert);assert.equal(converted.status,200,JSON.stringify(converted.result));assert.equal(converted.result.character.money,bought.result.character.money-50000);
   const gift=converted.result.giftSources.find(x=>x.name==="コーヒー"&&x.canSend);assert.ok(gift);assert.equal(gift.quantity,1);

   const names=["事件券居民1","事件券居民2","事件券居民3"];
   const visible='document.querySelector("#game")?.hidden===false';
   const pending='document.querySelector("#mail-submit")?.textContent==="重送未確認郵件"&&document.querySelector("#mail-submit")?.disabled===false';
   const normal='document.querySelector("#mail-submit")?.textContent==="寄出私人站內信"&&document.querySelector("#mail-submit")?.disabled===false';
   const login=async i=>{
     await until(chrome,'document.querySelector("#auth")?.hidden===false',"登入頁");
     await fill(chrome,'#login-form [name="username"]',"v66_actor_"+(i+1));await fill(chrome,'#login-form [name="password"]',"v66-password-"+(i+1));
     await click(chrome,'#login-form button[type=submit]');
     await until(chrome,visible+'&&document.querySelector("#character-name")?.textContent==='+JSON.stringify(names[i]),"帳號 "+names[i]);
   };
   const mailOpen=async()=>{await click(chrome,'#facility-shortcuts button[data-facility="mail-panel"]');await until(chrome,'document.querySelector("#mail-submit")?.getBoundingClientRect().height>0',"信箱可見");};
   const switchTo=async i=>{await click(chrome,"#logout");await login(i);await mailOpen();};
   const browserState=()=>evaluate(chrome,"(async()=>await(await fetch('/api/state')).json())()");
   const readField=sel=>evaluate(chrome,"document.querySelector("+JSON.stringify(sel)+").value");
   const compose=async(key,recipient,qty,points,message)=>{
     const selected=await evaluate(chrome,"(()=>{const e=document.querySelector('#mail-gift');e.value="+JSON.stringify(key)+";e.dispatchEvent(new Event('change',{bubbles:true}));return e.value;})()");
     assert.equal(selected,key);
     await fill(chrome,"#mail-recipient",recipient);await fill(chrome,"#mail-gift-quantity",qty);await fill(chrome,"#mail-kpoint",points);
     assert.equal(await evaluate(chrome,"(()=>{const e=document.querySelector('#mail-message');e.value="+JSON.stringify(message)+";e.dispatchEvent(new Event('input',{bubbles:true}));return e.value;})()"),message);
   };
   const ordinary={key:String(gift.sourceLine),qty:1,points:5,to:names[1],message:"ありがとう　普通複合信 <b>文字</b>"};
   const coupon={key:"coupon",qty:3,points:4,to:names[2],message:"ありがとう　優惠複合信"};
   const input=async x=>compose(x.key,x.to,x.qty,x.points,x.message);
   const record=async()=>evaluate(chrome,"window.v83Gate.requests");
   const confirm=async value=>evaluate(chrome,"window.confirm=()=>"+value);
   const checkPending=async x=>{
     await until(chrome,pending,"未確認封包");
     assert.equal(await readField("#mail-gift"),x.key);assert.equal(await readField("#mail-gift-quantity"),String(x.qty));assert.equal(await readField("#mail-kpoint"),String(x.points));
     for(const sel of ["#mail-recipient","#mail-message","#mail-gift","#mail-gift-quantity","#mail-kpoint"])assert.equal(await evaluate(chrome,"document.querySelector("+JSON.stringify(sel)+").disabled"),true);
   };
   const emptyScope=async i=>{
     await until(chrome,normal,"新帳號無舊待送");
     assert.equal(await readField("#mail-recipient"),"");assert.equal(await readField("#mail-gift"),"");assert.equal(await readField("#mail-kpoint"),"0");
     assert.equal(await evaluate(chrome,"document.querySelector('#character-name').textContent"),names[i]);
   };
   const setGate=async mode=>evaluate(chrome,"(()=>{const real=window.v83RealFetch;const g=window.v83Gate={mode:"+JSON.stringify(mode)+",requests:[],responses:[],held:false,jsonRead:false,lost:false};window.fetch=async(input,init)=>{const match=String(input)==='/api/gift/send';if(match)g.requests.push(JSON.parse(init.body));const response=await real(input,init);if(match&&!response.ok){const data=await response.clone().json();g.responses.push({status:response.status,error:data.error});}if(match&&response.ok&&g.requests.length===1){if(g.mode==='hold'){g.held=true;await new Promise(resolve=>g.release=resolve);const json=response.json.bind(response);response.json=async()=>{const data=await json();g.jsonRead=true;return data;};}else if(g.mode==='lose'){g.lost=true;throw Error('V83 deliberate response loss after commit');}}return response;};return true;})()");
   const checkCopies=(req,baseline)=>{
     assert.ok(req.requestId);assert.equal(req.recipientName,baseline.to);assert.equal(req.message,baseline.message);assert.equal(req.quantity,baseline.qty);assert.equal(req.kpointAmount,baseline.points);
     if(baseline.key==="coupon"){assert.equal(req.giftCoupon,true);assert.equal(req.sourceLine,undefined);}else{assert.equal(req.sourceLine,Number(baseline.key));}
     const saved=snap(),event=saved.gift_events.find(x=>x.request_id===req.requestId);assert.ok(event);assert.equal(event.kpoint_amount,baseline.points);
     const copies=saved.gift_mail_messages.filter(x=>x.event_id===event.id);
     assert.equal(copies.length,2);assert.deepEqual(copies.map(x=>x.direction).sort(),["inbox","sent"]);assert.ok(copies.every(x=>x.kpoint_amount===baseline.points&&x.message===baseline.message&&x.quantity===baseline.qty));
     assert.equal(saved.private_mail_events.filter(x=>x.message===baseline.message).length,0);
     return saved;
   };
   const fault=async x=>{
     const before=snap();await setGate("none");await input(x);await confirm(true);
     sql(d=>d.exec("CREATE TRIGGER v83_copy_fault BEFORE UPDATE OF kpoint_amount ON gift_mail_messages WHEN NEW.direction='sent' BEGIN SELECT RAISE(ABORT,'v83 copy fault'); END"),true);
     await click(chrome,"#mail-submit");
     await until(chrome,normal+'&&(()=>{const e=document.querySelector("#mail-compose + .operation-feedback.error[role=alert]");return e?.textContent.includes("v83 copy fault")&&e.getBoundingClientRect().height>0;})()',"真 UI 表單旁錯誤與清除待送");
     assert.deepEqual(await evaluate(chrome,"window.v83Gate.responses"),[{status:400,error:"v83 copy fault"}]);
     assert.equal((await record()).length,1);assert.deepEqual(snap(),before);
     sql(d=>d.exec("DROP TRIGGER v83_copy_fault"),true);
   };
   chrome=await openChrome(join(workspace,"chrome"));await chrome.send("Page.enable");await chrome.send("Runtime.enable");await viewport(chrome,1440,900);
   await chrome.send("Page.navigate",{url:srv.url});await login(0);await mailOpen();
   assert.equal((await browserState()).couponBalance,5);
   await evaluate(chrome,"window.v83RealFetch=window.fetch.bind(window)");
   const initial=snap();await setGate("none");await input(ordinary);await confirm(false);await click(chrome,"#mail-submit");
   assert.equal((await record()).length,0);assert.deepEqual(snap(),initial);await until(chrome,normal,"取消無待送");
   await fault(ordinary);
   await setGate("hold");await input(ordinary);await confirm(true);await click(chrome,"#mail-submit");
   await until(chrome,"window.v83Gate.held===true","已提交但回應被刻意延遲");
   const ordinaryReq=(await record())[0];const ordinaryCommitted=checkCopies(ordinaryReq,ordinary);
   assert.deepEqual(ordinaryCommitted.balances,[7,1,8]);assert.equal((await record()).length,1);
   await switchTo(1);await viewport(chrome,768,1024);await emptyScope(1);
   const received=await browserState();const om=received.mailbox.find(m=>m.message===ordinary.message);assert.equal(om.giftName,"コーヒー");assert.equal(om.quantity,1);assert.equal(om.kpointAmount,5);
   await evaluate(chrome,"window.v83Gate.release()");await until(chrome,"window.v83Gate.jsonRead===true","舊帳號回應實際讀入");
   await evaluate(chrome,"(async()=>{await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame);return true;})()");
   await emptyScope(1);assert.ok(await evaluate(chrome,"document.querySelector('#mail-messages').textContent.includes('<b>文字</b>')&&!document.querySelector('#mail-messages b')"));
   assert.deepEqual(snap(),ordinaryCommitted);
   await switchTo(0);await checkPending(ordinary);assert.equal((await browserState()).giftSources.some(x=>x.sourceLine===gift.sourceLine&&x.canSend),false);
   await click(chrome,"#mail-submit");await until(chrome,normal+'&&document.querySelector("#result-dialog-message")?.textContent.includes("重複")',"原帳號同 ID 確認");
   assert.deepEqual(await record(),[ordinaryReq,ordinaryReq]);assert.deepEqual(snap(),ordinaryCommitted);
   await fault(coupon);
   await setGate("lose");await input(coupon);await confirm(true);await click(chrome,"#mail-submit");await until(chrome,"window.v83Gate.lost===true&&"+pending,"回應遺失後待重送");
   const couponReq=(await record())[0];const couponCommitted=checkCopies(couponReq,coupon);assert.deepEqual(couponCommitted.balances,[3,1,12]);
   await switchTo(2);await viewport(chrome,375,812);await emptyScope(2);
   const cr=await browserState();const cm=cr.mailbox.find(m=>m.message===coupon.message);assert.equal(cm.giftName,"クーポン");assert.equal(cm.quantity,3);assert.equal(cm.kpointAmount,4);
   assert.equal(cr.couponBalance,0);assert.equal(cr.physicalCouponSaleOptions[0].quantity,3);assert.ok(!cr.mailbox.some(m=>m.message===ordinary.message));
   await switchTo(0);await checkPending(coupon);await click(chrome,"#mail-submit");await until(chrome,normal+'&&document.querySelector("#result-dialog-message")?.textContent.includes("重複")',"券同 ID 確認");
   assert.deepEqual(await record(),[couponReq,couponReq]);assert.deepEqual(snap(),couponCommitted);
   assert.equal((await browserState()).couponBalance,2);assert.deepEqual(couponCommitted.character_coupons.map(r=>[r.user_id,r.quantity]),[[1,2]]);
   await evaluate(chrome,"window.fetch=window.v83RealFetch");
   await chrome.stop();chrome=null;await srv.stop({preserveData:true});srv=null;srv=await start("multi",null,dir);
   chrome=await openChrome(join(workspace,"restart"));await chrome.send("Page.enable");await chrome.send("Runtime.enable");await viewport(chrome,1440,900);
   await chrome.send("Page.navigate",{url:srv.url});await login(0);await mailOpen();await emptyScope(0);
   const after=await browserState();assert.equal(after.character.kpoint,3);assert.equal(after.couponBalance,2);
   assert.equal(after.mailbox.filter(m=>[ordinary.message,coupon.message].includes(m.message)).length,2);
   for(const req of [ordinaryReq,couponReq]){
     const r=await evaluate(chrome,"(async()=>{const r=await fetch('/api/gift/send',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify("+JSON.stringify(req)+")});return {status:r.status,result:await r.json()};})()");
     assert.equal(r.status,200);assert.equal(r.result.giftResult.replayed,true);assert.equal(r.result.giftResult.kpointAmount,req.kpointAmount);
   }
   assert.deepEqual(snap(),couponCommitted);used(srv);
   await switchTo(1);assert.ok((await browserState()).mailbox.some(m=>m.message===ordinary.message&&m.kpointAmount===5));
   await switchTo(2);assert.ok((await browserState()).mailbox.some(m=>m.message===coupon.message&&m.kpointAmount===4));
   console.log("V83_COMPOSITE_CHROME "+JSON.stringify({actualHTTP:true,sqlite:true,realChrome:true,sourceEvent30:true,couponsEarned:5,paidCoffee:1500,paidConversion:50000,controlledShelf:true,controlledClock:true,controlledEventRng:true,controlledLove:true,controlledKpoint:true,noInventoryInjection:true,noCouponInjection:true,cancel:true,faultRollbackBoth:true,lateResponseAfterAccountSwitch:true,lostResponse:true,sameRequestId:true,sameMailCopies:true,thirdAccountIsolation:true,restart:true,widths:[1440,768,375],human:false}));
 }finally{await chrome?.stop();await srv?.stop();rmSync(dir,{force:true,recursive:true});rmSync(workspace,{force:true,recursive:true,maxRetries:50,retryDelay:200});}
});
