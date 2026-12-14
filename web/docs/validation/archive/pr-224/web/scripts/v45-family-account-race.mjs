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
    window.hRetry={lost:false,requests:[],responses:[]};
    window.fetch=async(input,init)=>{
      const matches=String(input)===${JSON.stringify("/api/"+path)};
      if(matches)window.hRetry.requests.push(JSON.parse(init.body));
      const response=await real(input,init);
      if(matches)window.hRetry.responses.push({status:response.status,body:response.ok?null:await response.clone().text()});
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


async function browserLogin(chrome,srv,cookie){
 await chrome.send("Page.enable");await chrome.send("Runtime.enable");await chrome.send("Network.enable");
 const sep=cookie.indexOf("=");assert.ok(sep>0);
 assert.equal((await chrome.send("Network.setCookie",{name:cookie.slice(0,sep),value:cookie.slice(sep+1),url:srv.url})).success,true);
 await viewport(chrome,1440,900);
 await chrome.send("Page.navigate",{url:srv.url});
 await until(chrome,"document.querySelector('#game')?.hidden===false&&document.querySelector('#home-family')?.hidden===false","family home");
 await evaluate(chrome,"window.confirm=()=>true");
 await click(chrome,"#home-family");
 await until(chrome,"document.querySelector('#family-status')?.textContent==='已讀取媒合所。'&&document.querySelectorAll('#family-content button').length>0","family overview");
}
// Use visible exact text to locate a real control; derive CSS path, do not modify DOM.
async function byText(chrome,scope,tag,label){
 const path=await evaluate(chrome,`(()=>{const root=document.querySelector(${JSON.stringify(scope)});if(!root)return null;const matches=[...root.querySelectorAll(${JSON.stringify(tag)})].filter(x=>x.textContent.trim()===${JSON.stringify(label)}&&x.getClientRects().length);if(matches.length!==1)return {matches:matches.length};let e=matches[0],parts=[];while(e!==root){parts.unshift(e.tagName.toLowerCase()+':nth-child('+([...e.parentElement.children].indexOf(e)+1)+')');e=e.parentElement;}return ${JSON.stringify(scope)}+' > '+parts.join(' > ');})()`);
 assert.equal(typeof path,"string","visible unique "+label+": "+JSON.stringify(path));return path;
}
async function press(chrome,scope,label){await click(chrome,await byText(chrome,scope,"button",label));}

test("V45 true Chrome delayed read, committed write and rejected write across actual logout and login",{timeout:180000},async()=>{
 let srv=await start("multi"),dir=srv.directory,ch=null;
 try{
  const accounts=[];for(const i of [1,2]){
   const a=await api(srv.url,"register",{username:"v45_actor_"+i,password:"v45-password-"+i});assert.equal(a.status,200);
   assert.equal((await api(srv.url,"character",{name:"切換居民"+i,gender:i===2?"female":"male",stats:defaultStats()},a.cookie)).status,200);accounts.push(a);
  }
  const [a,b]=accounts;
  const db=new DatabaseSync(join(dir,"multi.sqlite"));try{db.prepare("UPDATE characters SET stats_json=?,money=1000000").run(JSON.stringify({...defaultStats(),love:200}));}finally{db.close();}
  for(const [i,who] of accounts.entries())assert.equal((await api(srv.url,"family/action",{action:"register",input:{comment:"原資料"+(i+1)},requestId:"v45_profile_"+i},who.cookie)).status,200);
  const state=async who=>(await api(srv.url,"state",undefined,who.cookie)).result;
  // Keep independent authenticated HTTP observers; actual browser logout revokes only its own session.
  const observers=[];for(const i of [1,2]){const login=await api(srv.url,"login",{username:"v45_actor_"+i,password:"v45-password-"+i});assert.equal(login.status,200,JSON.stringify(login.result));assert.ok(login.cookie);assert.notEqual(login.cookie,accounts[i-1].cookie);observers.push(login);}
  const overview=async who=>{const res=await api(srv.url,"family/overview",undefined,observers[accounts.indexOf(who)].cookie);assert.equal(res.status,200,JSON.stringify(res.result));return res.result;};
  const keys=await Promise.all(accounts.map(async who=>"town-family-pending-"+(await state(who)).enterpriseReceiptScope));assert.notEqual(keys[0],keys[1]);
  ch=await openChrome(join(dir,"chrome"));await browserLogin(ch,srv,a.cookie);
  const comment='#family-content [data-family-input="留言"]',reg='#family-content [data-family-button="登錄／更新"]';
  const self=async()=>evaluate(ch,"({name:document.querySelector('#character-name').textContent,comment:document.querySelector("+JSON.stringify(comment)+")?.value,retry:document.querySelector('#family-retry').hidden})");
  const open=async expected=>{
   await click(ch,"#home-family");
   await until(ch,"document.querySelector('#family-status')?.textContent==='已讀取媒合所。'&&document.querySelector("+JSON.stringify(comment)+")?.value==="+JSON.stringify(expected),"family loaded "+expected);
  };
  const switchTo=async(i,expected)=>{
   await click(ch,"#logout");
   await until(ch,"document.querySelector('#auth')?.hidden===false&&document.querySelector('#family-content').childElementCount===0","true logout and cleared family DOM");
   await fill(ch,'#login-form [name="username"]',"v45_actor_"+i);await fill(ch,'#login-form [name="password"]',"v45-password-"+i);
   await click(ch,"#login-form button[type=submit]");
   await until(ch,"document.querySelector('#game')?.hidden===false&&document.querySelector('#character-name')?.textContent==="+JSON.stringify("切換居民"+i),"true login "+i);
   await open(expected);
  };
  const arm=async(kind)=>{
   await evaluate(ch,`(()=>{if(!window.v45RealFetch)window.v45RealFetch=window.fetch.bind(window);const real=window.v45RealFetch;
    let release;const gate=new Promise(ok=>release=ok);const h=window.v45Hold={kind:${JSON.stringify(kind)},status:null,request:null,parsed:false,done:false,release};
    window.fetch=async(input,init)=>{const path=String(input),match=h.status===null&&(h.kind==='read'?path.startsWith('/api/family/overview?'):path==='/api/family/action');
     if(match){h.request=init?.body?JSON.parse(init.body):path;const response=await real(input,init);h.status=response.status;await gate;const json=response.json.bind(response);response.json=async()=>{const result=await json();h.parsed=true;setTimeout(()=>h.done=true,0);return result;};return response;}return real(input,init);};return true;})()`);
  };
  const held=async(status)=>{await until(ch,"window.v45Hold?.status==="+status,"held real server response");};
  const release=async()=>{await evaluate(ch,"window.v45Hold.release();true");await until(ch,"window.v45Hold?.done===true","late response parsed");await evaluate(ch,"window.fetch=window.v45RealFetch;true");};
  assert.deepEqual(await self(),{name:"切換居民1",comment:"原資料1",retry:true});
  await arm("read");await click(ch,"#family-refresh");await held(200);
  await switchTo(2,"原資料2");await release();
  assert.deepEqual(await self(),{name:"切換居民2",comment:"原資料2",retry:true});
  await switchTo(1,"原資料1");
  await arm("write");await fill(ch,comment,"甲已提交但回應延後");await click(ch,reg);await held(200);
  const request=await evaluate(ch,"window.v45Hold.request");assert.equal(request.input.comment,"甲已提交但回應延後");assert.ok(request.requestId);
  assert.equal((await overview(a)).ownProfile.comment,request.input.comment);
  await switchTo(2,"原資料2");await release();
  assert.deepEqual(await self(),{name:"切換居民2",comment:"原資料2",retry:true});
  assert.equal(await evaluate(ch,"sessionStorage.getItem("+JSON.stringify(keys[1])+")"),null);
  assert.deepEqual(await evaluate(ch,"JSON.parse(sessionStorage.getItem("+JSON.stringify(keys[0])+"))"),request);
  await switchTo(1,request.input.comment);
  assert.equal(await evaluate(ch,"document.querySelector('#family-retry').hidden"),false);
  await evaluate(ch,`(()=>{const real=window.v45RealFetch;window.v45Replay=null;window.fetch=async(input,init)=>{const res=await real(input,init);if(String(input)==='/api/family/action')window.v45Replay={body:JSON.parse(init.body),response:(await res.clone().json()).familyResult};return res;};return true;})()`);
  await click(ch,"#family-retry");await until(ch,"window.v45Replay?.response?.replayed===true&&document.querySelector('#family-retry').hidden","same receipt replay");
  assert.deepEqual(await evaluate(ch,"window.v45Replay.body"),request);await evaluate(ch,"window.fetch=window.v45RealFetch;true");
  // Actual server 400 (blank message) held until next account, never simulate an error response.
  await arm("error");const invite='[data-family-section="切換居民2"] [data-family-button="寄出告白"]';
  await click(ch,invite);await held(400);const invalid=await evaluate(ch,"window.v45Hold.request");assert.equal(invalid.message,"");
  await switchTo(2,"原資料2");await release();
  assert.deepEqual(await self(),{name:"切換居民2",comment:"原資料2",retry:true});
  assert.equal(await evaluate(ch,"[...document.querySelectorAll('[role=alert]')].some(x=>x.textContent.includes('請輸入訊息'))"),false);
  assert.equal(await evaluate(ch,"sessionStorage.getItem("+JSON.stringify(keys[1])+")"),null);
  const read=new DatabaseSync(join(dir,"multi.sqlite"),{readOnly:true});try{
   assert.deepEqual(read.prepare("PRAGMA foreign_key_check").all(),[]);
   assert.equal(read.prepare("SELECT COUNT(*) n FROM family_receipts WHERE user_id=1 AND request_id=?").get(request.requestId).n,1);
   assert.equal(read.prepare("SELECT COUNT(*) n FROM family_receipts WHERE request_id=?").get(invalid.requestId).n,0);
   assert.equal(read.prepare("SELECT COUNT(*) n FROM family_invites").get().n,0);
  }finally{read.close();}
  assert.equal((await overview(b)).ownProfile.comment,"原資料2");assert.equal((await overview(a)).ownProfile.comment,request.input.comment);
  for(const width of [768,375]){await viewport(ch,width,900);assert.deepEqual(await self(),{name:"切換居民2",comment:"原資料2",retry:true});}
  // Return to A; rejected pending must be cleared by a real same-ID retry returning 400.
  await switchTo(1,request.input.comment);
  assert.deepEqual(await evaluate(ch,"JSON.parse(sessionStorage.getItem("+JSON.stringify(keys[0])+"))"),invalid);
  assert.equal(await evaluate(ch,"document.querySelector('#family-retry').hidden"),false);
  await evaluate(ch,`(()=>{const real=window.v45RealFetch;window.v45RejectedReplay=null;window.fetch=async(input,init)=>{const res=await real(input,init);if(String(input)==="/api/family/action")window.v45RejectedReplay={body:JSON.parse(init.body),status:res.status};return res;};return true;})()`);
  await click(ch,"#family-retry");await until(ch,"window.v45RejectedReplay?.status===400&&document.querySelector('#family-retry').hidden","owner rejected pending cleared");
  assert.deepEqual(await evaluate(ch,"window.v45RejectedReplay.body"),invalid);
  assert.equal(await evaluate(ch,"sessionStorage.getItem("+JSON.stringify(keys[0])+")"),null);
  await evaluate(ch,"window.fetch=window.v45RealFetch;true");
  const finalDb=new DatabaseSync(join(dir,"multi.sqlite"),{readOnly:true});try{assert.equal(finalDb.prepare("SELECT COUNT(*) n FROM family_receipts WHERE request_id=?").get(invalid.requestId).n,0);assert.equal(finalDb.prepare("SELECT COUNT(*) n FROM family_invites").get().n,0);}finally{finalDb.close();}
  console.log("V45_ACCOUNT_RACE "+JSON.stringify({lateRead:true,lateCommit:true,lateError:true,realLogoutLogin:true,scopeReplay:true,rejectedPendingCleared:true,sqlite:true,widths:[1440,768,375],controlled:true,human:false}));
 }finally{await ch?.stop();await srv.stop();}
});
