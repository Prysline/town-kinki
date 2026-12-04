// U1 visual evidence, same real server and Chrome CDP startup/hit-test contracts
// as browser-viewport-smoke.test.mjs at 5553cc6. Local copies isolate U from
// A/M's shared test file. No product injection, forced click or browser-clock authority.
// Solo phase selection uses the isolated SQLite offset fixture only; one real
// 5-minute UI fast-forward crosses 07:00. Multi uses live server time.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { mkdtempSync, rmSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join, resolve, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { CREATE_FORM_READY_EXPRESSION } from "./helpers/browser-readiness.mjs";

const WEB_ROOT=resolve(process.env.U_VISUAL_ROOT||resolve(dirname(fileURLToPath(import.meta.url)),".."));
const VARIANT=process.env.U_VISUAL_VARIANT||"after";
assert.ok(["before","after"].includes(VARIANT),"explicit evidence variant");
const CAPTURE=process.env.U_VISUAL_CAPTURE_DIR?resolve(process.env.U_VISUAL_CAPTURE_DIR):null;
const pause=ms=>new Promise(ok=>setTimeout(ok,ms));
async function freePort(){
  const socket=createServer();
  return new Promise((ok,fail)=>{
    socket.once("error",fail);
    socket.listen(0,"127.0.0.1",()=>{
      const port=socket.address().port;
      socket.close(()=>ok(port));
    });
  });
}
async function startWeb(dir,mode="solo"){
  const port=await freePort();
  const child=spawn(process.execPath,["src/server.mjs"],{
    cwd:WEB_ROOT,env:{...process.env,GAME_MODE:mode,
      HOST:"127.0.0.1",PORT:String(port),DATA_DIR:dir,GAME_TIMEZONE:"Asia/Taipei"}
  });
  let output="";
  child.stdout.on("data",x=>output+=x);
  child.stderr.on("data",x=>output+=x);
  const url="http://127.0.0.1:"+port;
  for(let i=0;i<100;i++){
    if(child.exitCode!==null)break;
    try{
      if((await fetch(url+"/api/state",{signal:AbortSignal.timeout(350)})).ok)
        return {url,async stop(){
          if(child.exitCode!==null)return;
          const done=new Promise(ok=>child.once("exit",ok));
          child.kill();
          await Promise.race([done,pause(1500)]);
        }};
    }catch{}
    await pause(100);
  }
  child.kill();
  throw new Error("瀏覽器測試所需 Web 伺服器無法啟動："+output);
}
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
async function click(cdp,selector){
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
async function setViewport(cdp,width,height){
  await cdp.send("Emulation.setDeviceMetricsOverride",{
    width,height,deviceScaleFactor:1,mobile:width<=768,
    screenWidth:width,screenHeight:height
  });
  await pause(150);
}
async function assertViewport(cdp,width){
  const actual=await evaluate(cdp,"({width:innerWidth,client:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth})");
  console.log("V115_VIEWPORT_ACTUAL "+JSON.stringify({expected:width,...actual}));
  assert.equal(actual.width,width,"Chrome 視埠寬度不符");
  assert.ok(actual.scroll<=actual.client+8,
    width+"px 文件寬度溢出："+JSON.stringify(actual));
}

const SIZES=[[1440,900],[768,1024],[375,812]];
const THEMES={
  morning:["#fff0c9","#654d2c","#ffcc66","#465f75"],
  day:["#fff9dc","#5b4c2e","#ffff99","#425e70"],
  sunset:["#ffe3d4","#673c41","#ff9966","#68546b"],
  evening:["#34334f","#272742","#666699","#465d77"],
  night:["#1c2240","#14192f","#333366","#3c596f"]
};
const rgb=hex=>"rgb("+[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)).join(", ")+")";
function expectedPhase(ms){
  const hour=new Date(ms+8*3600000).getUTCHours();
  return hour<7||hour>=22?"night":hour<10?"morning":hour<16?"day":hour<18?"sunset":"evening";
}
async function type(cdp,selector,value){
  await click(cdp,selector);
  await cdp.send("Input.insertText",{text:value});
  assert.equal(await evaluate(cdp,"document.querySelector("+JSON.stringify(selector)+").value"),value);
}
async function closeResult(cdp){
  if(await evaluate(cdp,"document.querySelector('#result-dialog').open"))
    await click(cdp,"#result-dialog-close");
}
async function top(cdp){
  await evaluate(cdp,"window.scrollTo(0,0);true");
  await pause(250);
}
async function state(cdp){
  return evaluate(cdp,"(async()=>{const r=await fetch('/api/state');if(!r.ok)throw Error('HTTP '+r.status);const s=await r.json();return {mode:s.mode,ms:s.gameTimeMs,zone:s.gameTimeZone,name:s.character?.name??null}})()");
}
async function assertTheme(cdp,phase,mapSelector){
  await until(cdp,"document.documentElement?.dataset.townTime==="+JSON.stringify(phase),"theme "+phase);
  const actual=await evaluate(cdp,`(()=>{const css=s=>getComputedStyle(document.querySelector(s)).backgroundColor;
    const map=document.querySelector(${JSON.stringify(mapSelector)});
    const button=document.querySelector('#facility-tabs button[aria-selected=true]');
    return {phase:document.documentElement.dataset.townTime,page:css('body'),header:css('.header'),compact:css('#compact-status'),map:getComputedStyle(map).backgroundColor,mapImage:getComputedStyle(map).backgroundImage,
    selected:button?getComputedStyle(button).backgroundColor:null,cells:map.querySelectorAll('.map-cell').length};})()`);
  const [page,header,map,action]=THEMES[phase];
  assert.equal(actual.phase,phase);
  assert.equal(actual.page,rgb(page));
  assert.equal(actual.header,rgb(header));
  assert.equal(actual.compact,rgb(header));
  assert.equal(actual.map,rgb(map));
  assert.ok(actual.mapImage.includes("/legacy-assets/"),"original map background retained");
  assert.equal(actual.cells,192);
  if(mapSelector==="#town-map")assert.equal(actual.selected,rgb(action));
}
async function capture(cdp,name,manifest){
  if(!CAPTURE)return;
  mkdirSync(CAPTURE,{recursive:true});
  const shot=await cdp.send("Page.captureScreenshot",{format:"png",fromSurface:true,captureBeyondViewport:false});
  assert.ok(shot.data,"Chrome screenshot data");
  const bytes=Buffer.from(shot.data,"base64");
  assert.equal(bytes.subarray(1,4).toString(),"PNG");
  writeFileSync(join(CAPTURE,name+".png"),bytes);
  manifest.push({file:name+".png",bytes:bytes.length});
}
async function views(cdp,mode,screen,phase,mapSelector,manifest){
  for(const [width,height] of SIZES){
    await top(cdp);
    await viewport(cdp,width,height);
    await assertTheme(cdp,phase,mapSelector);
    if(VARIANT==="after"){
      const h=await evaluate(cdp,"document.querySelector('.header').getBoundingClientRect().height");
      assert.ok(h>=(width<=780?60:68),"U1 header minimum");
      if(screen==="landing"){
        const radius=await evaluate(cdp,"getComputedStyle(document.querySelector('.town-home')).borderRadius");
        assert.equal(radius,"12px");
        if(mode==="multi"){
          const controls=await evaluate(cdp,`[...document.querySelectorAll('#auth input,#auth button[type=submit]')].map(e=>({height:e.getBoundingClientRect().height,radius:getComputedStyle(e).borderRadius}))`);
          assert.equal(controls.length,6);
          for(const c of controls){assert.ok(c.height>=44);assert.equal(c.radius,"7px");}
        }
      }
    }
    await capture(cdp,mode+"-"+screen+"-"+phase+"-"+width,manifest);
  }
  await viewport(cdp,1440,900);
  await top(cdp);
}
async function navigate(cdp,url){
  const result=await cdp.send("Page.navigate",{url});
  assert.ok(!result.errorText,result.errorText);
}
function seedClock(dir,ms){
  const db=new DatabaseSync(join(dir,"solo.sqlite"));
  try{
    const offset=ms-Date.now();
    assert.ok(offset>0&&offset<3*86400000,"isolated future clock fixture");
    assert.equal(db.prepare("UPDATE solo_clock SET offset_ms=? WHERE id=1").run(offset).changes,1);
  }finally{db.close();}
}
async function createResident(cdp,name){
  await until(cdp,CREATE_FORM_READY_EXPRESSION,"create form");
  await type(cdp,'#create-form [name="name"]',name);
  await click(cdp,"#create-submit");
  await until(cdp,"document.querySelector('#game')?.hidden===false&&document.querySelectorAll('#town-map button.map-cell').length===192","actual resident/map");
  await closeResult(cdp);
  assert.equal((await state(cdp)).name,name);
}
async function bankTab(cdp){
  await click(cdp,"#facility-tab-bank");
  await until(cdp,"document.querySelector('#facility-pane-bank')?.hidden===false","bank pane reachable");
}
async function assertMultiClock(cdp){
  const s=await state(cdp);
  assert.equal(s.mode,"multi");
  assert.equal(s.zone,"Asia/Taipei");
  assert.ok(Math.abs(Date.now()-s.ms)<15000,"live server clock");
  assert.equal(await evaluate(cdp,"document.querySelector('#solo-time-panel').hidden"),true);
  return expectedPhase(s.ms);
}

const boundaries={7:["night","morning"],10:["morning","day"],16:["day","sunset"],18:["sunset","evening"],22:["evening","night"]};
const hour=Number(process.env.V114_BOUNDARY), pair=boundaries[hour];assert.ok(pair,"explicit boundary");
const widths={7:[1440,900],10:[768,1024],16:[375,812],18:[1440,900],22:[375,812]};
test("V114 same-document real-wall-clock transition "+hour+":00",{timeout:120000},async()=>{
 const root=mkdtempSync(join(tmpdir(),"town-v114-wall-"));
 const dir=join(root,"solo");let web=null,chrome=null;
 const offset=()=>{const d=new DatabaseSync(join(dir,"solo.sqlite"));try{return d.prepare("SELECT offset_ms FROM solo_clock WHERE id=1").get().offset_ms;}finally{d.close();}};
 const read=()=>evaluate(chrome,"(()=>({wall:Date.now(),timeOrigin:performance.timeOrigin,phase:document.documentElement.dataset.townTime,clock:document.querySelector('#solo-game-time')?.textContent,visible:document.querySelector('#game')?.hidden===false,api:performance.getEntriesByType('resource').filter(e=>e.name.includes('/api/')).map(e=>({url:new URL(e.name).pathname,end:e.responseEnd}))}))()");
 try{
  web=await startWeb(dir,"solo");
  // Legal actual character endpoint, setup only. No product modification or test-time clock override.
  const stats=Object.fromEntries(["kokugo","suugaku","rika","syakai","eigo","ongaku","bijutu","looks","tairyoku","kenkou","speed","power","wanryoku","kyakuryoku","love","unique","etti"].map(k=>[k,20]));
  const create=await fetch(web.url+"/api/character",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:"V114時鐘居民",gender:"other",stats})});
  assert.equal(create.status,200,await create.text());
  chrome=await openChrome(join(root,"profile"));
  await chrome.send("Page.enable");await chrome.send("Runtime.enable");
  await chrome.send("Emulation.setTimezoneOverride",{timezoneId:"America/Los_Angeles"});
  // Apply metrics before navigation; about:blank lacks the product viewport meta tag.
  await setViewport(chrome,...widths[hour]);
  const tomorrow=Math.floor((Date.now()+8*3600000)/86400000)*86400000-8*3600000+86400000;
  const boundary=tomorrow+hour*3600000;
  // Exactly one initial offset fixture before first game document; from now on the real wall clock alone advances time.
  seedClock(dir,boundary-22000);
  const fixed=offset();
  await navigate(chrome,web.url);
  await until(chrome,"document.querySelector('#game')?.hidden===false&&document.querySelectorAll('#town-map button.map-cell').length===192","initial game/map");
  await assertViewport(chrome,widths[hour][0]);
  await assertTheme(chrome,pair[0],"#town-map");
  const s0=await state(chrome), initial=await read();
  assert.equal(s0.zone,"Asia/Taipei");assert.equal(s0.mode,"solo");assert.equal(s0.name,"V114時鐘居民");
  assert.equal(expectedPhase(s0.ms),pair[0]);assert.ok(s0.ms<boundary&&boundary-s0.ms<=23000);
  assert.ok(initial.clock?.includes("遊戲時間"));assert.equal(initial.phase,pair[0]);
  const changes=[];let last=initial.phase,observed=null;
  const deadline=Date.now()+30000;
  while(Date.now()<deadline){
   const sample=await read();
   assert.equal(sample.timeOrigin,initial.timeOrigin,"same document, no reload");
   assert.equal(sample.visible,true);
   if(sample.phase!==last){changes.push({from:last,to:sample.phase,wall:sample.wall,estimatedGame:sample.wall+fixed,clock:sample.clock});last=sample.phase;}
   if(sample.phase===pair[1]){observed=sample;break;}
   assert.equal(sample.phase,pair[0]);
   await pause(250);
  }
  console.log("V114_WALL_OBS "+JSON.stringify({hour,initial,s0,boundary,offset:fixed,changes,observed,controlledInitialOffset:true,human:false}));
  assert.ok(observed,"true wall time crossed, UI must update without manual action");
  assert.equal(changes.length,1);
  assert.ok(observed.wall+fixed>=boundary-1000&&observed.wall+fixed<=boundary+8000,"phase follows real server wall clock within polling/render tolerance");
  await assertTheme(chrome,pair[1],"#town-map");
  const s1=await state(chrome),end=await read();
  assert.equal(end.timeOrigin,initial.timeOrigin);
  assert.equal(s1.zone,"Asia/Taipei");assert.equal(expectedPhase(s1.ms),pair[1]);
  assert.ok(s1.ms>=boundary);assert.equal(offset(),fixed,"no fast-forward or offset mutation");
  assert.ok(Math.abs((s1.ms-s0.ms)-(end.wall-initial.wall))<3000,"server and wall elapsed agree");
  assert.notEqual(end.clock,initial.clock);
  assert.equal(end.api.some(e=>e.url==="/api/solo/time/advance"),false);
  console.log("V114_WALL_PASS "+JSON.stringify({hour,from:pair[0],to:pair[1],viewport:widths[hour],initial,observed,end,s0,s1,offset:fixed,controlledInitialOffset:true,realElapsed:true,manualAdvance:false,reload:false,human:false}));
 }finally{
  if(chrome)await chrome.stop();if(web)await web.stop();rmSync(root,{recursive:true,force:true});
 }
});
