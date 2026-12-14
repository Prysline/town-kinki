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
test("V42 true Chrome two-account family profile, consent inbox, retry, date and restart",{timeout:180000},async()=>{
 let srv=await start("multi"),directory=srv.directory,ca=null,cb=null;
 try{
  const accounts=[];
  for(const i of [1,2,3]){
   const a=await api(srv.url,"register",{username:"v42_family_"+i,password:"v42-family-password-"+i});assert.equal(a.status,200);
   assert.equal((await api(srv.url,"character",{name:"家庭瀏覽"+i,gender:i===2?"female":"male",stats:defaultStats()},a.cookie)).status,200);accounts.push(a);
  }
  const [a,b,c]=accounts;
  const seed=new DatabaseSync(join(directory,"multi.sqlite"));
  try{seed.prepare("UPDATE characters SET stats_json=?,money=1000000").run(JSON.stringify({...defaultStats(),love:200}));}finally{seed.close();}
  const overview=async who=>(await api(srv.url,"family/overview",undefined,who.cookie)).result;
  const state=async who=>(await api(srv.url,"state",undefined,who.cookie)).result;
  ca=await openChrome(join(directory,"chrome-a"));cb=await openChrome(join(directory,"chrome-b"));
  await browserLogin(ca,srv,a.cookie);await browserLogin(cb,srv,b.cookie);
  for(const [i,ch] of [[1,ca],[2,cb]]){
   await fill(ch,"#family-content > section:first-of-type input","瀏覽登錄"+i);
   await press(ch,"#family-content","登錄／更新");
   await until(ch,"Array.from(document.querySelectorAll('#family-content button')).some(x=>x.textContent==='刪除登錄')&&document.querySelector('#family-retry').hidden","registered");
  }
  assert.equal((await overview(a)).ownProfile.comment,"瀏覽登錄1");assert.equal((await overview(b)).ownProfile.comment,"瀏覽登錄2");
  await click(ca,"#family-refresh");await until(ca,"Array.from(document.querySelectorAll('#family-content h3')).some(x=>x.textContent==='家庭瀏覽2')","recipient directory");
  await fill(ca,"#family-content > section:nth-of-type(2) > label input","家庭瀏覽2");
  await evaluate(ca,"window.v42BeforeSearch=document.querySelector('#family-content > section:nth-of-type(2)');true");
  await press(ca,"#family-content","搜尋");
  await until(ca,"window.v42BeforeSearch&&!window.v42BeforeSearch.isConnected&&document.querySelector('#family-content').textContent.includes('符合 1 人')","exact search has replaced directory DOM");
  const message="<b>真瀏覽器告白</b>";
  await fill(ca,"#family-content > section:nth-of-type(2) section input",message);
  await loseBattleResponse(ca,"family/action");
  assert.equal(await evaluate(ca,"document.querySelector('#family-content > section:nth-of-type(2) section input').value"),message,"告白前須確認新名冊輸入框保有訊息");
  await press(ca,"#family-content","寄出告白");
  try{await until(ca,"!document.querySelector('#family-retry').hidden&&!document.querySelector('#family-retry').disabled","lost consent request");}catch(e){console.log("V42_RETRY_DIAGNOSTIC "+JSON.stringify(await evaluate(ca,`({record:window.hRetry,retry:{hidden:document.querySelector('#family-retry').hidden,disabled:document.querySelector('#family-retry').disabled},dialog:document.querySelector('#result-dialog')?.textContent,feedback:[...document.querySelectorAll('[role="alert"]')].map(x=>x.textContent),inputs:[...document.querySelectorAll('#family-content input')].map(x=>({label:x.parentElement.textContent,value:x.value}))})`)));throw e;}
  assert.equal((await state(b)).mailbox.length,1);
  await click(ca,"#family-retry");await until(ca,"document.querySelector('#family-retry').hidden","retry completed");
  await verifyBattleRetry(ca);assert.equal((await state(b)).mailbox.length,1);
  assert.equal((await state(c)).mailbox.length,0);
  await cb.send("Page.reload");
  await until(cb,"document.querySelector('#game')?.hidden===false&&document.querySelectorAll('#mail-messages li').length===1","recipient mailbox reload");
  await evaluate(cb,"window.confirm=()=>true");await click(cb,"#facility-tab-mail");
  assert.equal(await evaluate(cb,"document.querySelector('#mail-messages li p').textContent"),message);
  assert.equal(await evaluate(cb,"Boolean(document.querySelector('#mail-messages li b'))"),false);
  await fill(cb,"#mail-messages li input","接受交往");
  await press(cb,"#mail-messages","接受");
  await until(cb,"document.querySelector('#family-retry').hidden&&Array.from(document.querySelectorAll('#family-content h3')).some(x=>x.textContent.includes('家庭瀏覽1（戀人）'))","accepted consent");
  assert.equal((await overview(b)).relations.length,1);assert.equal((await overview(c)).relations.length,0);
  await click(ca,"#home-family");await until(ca,"Array.from(document.querySelectorAll('#family-content h3')).some(x=>x.textContent.includes('家庭瀏覽2（戀人）'))","actor relation");
  const select="#family-content > section:nth-of-type(3) section select:first-of-type";
  assert.equal(await evaluate(ca,`(()=>{const e=document.querySelector(${JSON.stringify(select)});if(!e)return false;e.value='テニスをする';e.dispatchEvent(new Event('change',{bubbles:true}));return e.value==='テニスをする';})()`),true);
  const before=(await state(a)).character.money;
  await press(ca,"#family-content","邀約");await until(ca,"document.querySelector('#family-content').textContent.includes('合計 5')","date completed");
  assert.equal((await state(a)).character.money,before-3000);assert.equal((await overview(a)).relations[0].total,5);
  const read=()=>{const d=new DatabaseSync(join(directory,"multi.sqlite"),{readOnly:true});try{assert.deepEqual(d.prepare("PRAGMA foreign_key_check").all(),[]);return {relations:d.prepare("SELECT * FROM family_relations").all(),invites:d.prepare("SELECT * FROM family_invites").all(),receipts:d.prepare("SELECT * FROM family_receipts ORDER BY user_id,request_id").all(),links:d.prepare("SELECT * FROM family_mail_links ORDER BY mail_id").all()};}finally{d.close();}};
  const rows=read();assert.equal(rows.relations.length,1);assert.equal(rows.invites.length,1);assert.equal(rows.receipts.length,5);assert.equal(rows.links.length,4);
  for(const width of [768,375]){await viewport(ca,width,900);assert.ok(await evaluate(ca,"document.querySelector('#family-content').textContent.includes('家庭瀏覽2（戀人）')"));}
  await srv.stop({preserveData:true});srv=await start("multi",null,directory);
  await browserLogin(ca,srv,a.cookie);assert.deepEqual(read(),rows);
  assert.equal((await overview(a)).relations[0].total,5);
  assert.equal((await state(a)).character.money,before-3000);
  console.log("V42_FAMILY_CHROME "+JSON.stringify({twoProfiles:true,consent:true,mailText:true,retry:true,actualDate:true,sqlite:true,restart:true,widths:[1440,768,375],controlled:true,human:false}));
 }finally{await ca?.stop();await cb?.stop();await srv.stop();}
});
