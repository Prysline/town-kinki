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
      // Only a test that explicitly arms a native confirmation can accept it.
      let confirmSlot=null;
      const bankTraffic=[];
      const bankPosts=new Map();
      let trackBank=false;
      const rejectPending=message=>{
        for(const slot of pending.values()){clearTimeout(slot.timer);slot.fail(Error(message));}
        pending.clear();
      };
      ws.addEventListener("close",()=>rejectPending("Chrome CDP 連線中斷"));
      ws.addEventListener("message",event=>{
        const message=JSON.parse(event.data);
        if(message.method==="Page.javascriptDialogOpening"&&confirmSlot){
          const slot=confirmSlot;confirmSlot=null;clearTimeout(slot.timer);
          const valid=message.params.type==="confirm"&&message.params.message.includes(slot.expected);
          send("Page.handleJavaScriptDialog",{accept:valid}).then(()=>{
            if(valid)slot.ok(message.params.message);
            else slot.fail(Error("Unexpected native confirmation: "+message.params.message));
          },slot.fail);
        }
        if(trackBank&&message.method==="Network.requestWillBeSent"){
          const p=message.params,u=new URL(p.request.url);
          if(p.request.method==="POST"&&/^\/api\/bank(?:\/|$)/.test(u.pathname)){
            const entry={path:u.pathname,body:JSON.parse(p.request.postData||"{}"),status:null};
            bankPosts.set(p.requestId,entry);bankTraffic.push(entry);
          }
        }
        if(trackBank&&message.method==="Network.responseReceived"){
          const entry=bankPosts.get(message.params.requestId);
          if(entry)entry.status=message.params.response.status;
        }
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
      return {send,
        expectConfirm(expected){
          assert.equal(confirmSlot,null,"one native confirmation at a time");
          return new Promise((ok,fail)=>{
            const timer=setTimeout(()=>{confirmSlot=null;fail(Error("Native confirmation not opened: "+expected));},15000);
            confirmSlot={expected,ok,fail,timer};
          });
        },
        async trackBank(){trackBank=true;await send("Network.enable");},
        bankTraffic(){return structuredClone(bankTraffic);},
        async stop(){
          if(confirmSlot){clearTimeout(confirmSlot.timer);confirmSlot.fail(Error("Chrome closed during confirmation"));confirmSlot=null;}
          rejectPending("Chrome 已關閉");ws.close();await stopChromeProcess(child);await pause(500);
        }};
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
  if(mapSelector==="#town-map"){
    assert.equal(actual.selected,rgb(action));
    if(VARIANT==="after")await assertTownOverview(cdp);
  }
}
async function assertTownOverview(cdp){
  const a=await evaluate(cdp,`(async()=>{
    const s=await(await fetch('/api/state')).json();
    const heading=document.querySelector('#town-page-name'),clock=document.querySelector('#town-page-time');
    const nav=document.querySelector('#facility-shortcuts'),map=document.querySelector('#town-map');
    const buttons=[...nav.querySelectorAll('button')],r=nav.getBoundingClientRect();
    const instant=Date.parse(clock.dateTime);
    const format=new Intl.DateTimeFormat('zh-TW',{timeZone:s.gameTimeZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
    return {town:heading.textContent,expected:s.towns.find(t=>t.id===s.character.townId).name,clock:clock.textContent,
      formatted:format.format(new Date(instant)),drift:Math.abs(s.gameTimeMs-instant),
      width:innerWidth,columns:getComputedStyle(nav).gridTemplateColumns.split(' ').length,
      controls:buttons.map(e=>({height:e.getBoundingClientRect().height,inside:e.getBoundingClientRect().left>=r.left-1&&e.getBoundingClientRect().right<=r.right+1,facility:e.dataset.facility})),
      axes:map.querySelectorAll('.map-axis').length,cells:map.querySelectorAll('button.map-cell').length,
      cellWidth:map.querySelector('button.map-cell').getBoundingClientRect().width,
      hint:getComputedStyle(document.querySelector('#town-map-scroll-hint')).display};
  })()`);
  assert.equal(a.town,a.expected,"town heading uses live resident town");
  assert.equal(a.clock,a.formatted,"heading uses server timezone, not browser timezone");
  assert.ok(a.drift<10000,"heading clock must match server snapshot: "+JSON.stringify(a));
  assert.equal(a.columns,a.width<=800?3:a.width<=1100?4:6);
  assert.equal(a.controls.length,11);
  assert.ok(a.controls.every(c=>c.height>=44&&c.inside&&c.facility),JSON.stringify(a.controls));
  assert.equal(a.axes,29);assert.equal(a.cells,192);assert.equal(a.cellWidth,34);
  assert.equal(a.hint==="none",a.width>800);
}
// Existing status DOM only: verify the real server values and distinct cards.
async function assertResidentCards(cdp){
  const a=await evaluate(cdp,`(async()=>{
    const s=await(await fetch('/api/state')).json(),p=document.querySelector('#player-summary');
    const format=n=>new Intl.NumberFormat('zh-TW').format(n)+' 元';
    const value=id=>document.getElementById(id);
    const rect=e=>{const r=e.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}};
    const card=id=>{const e=value(id),row=e.parentElement,r=rect(row),v=rect(e),c=getComputedStyle(row);
      return {text:e.textContent,rect:r,display:c.display,radius:c.borderRadius,
        visible:e.checkVisibility(),inside:v.left>=r.left-1&&v.right<=r.right+1,overflow:e.scrollWidth<=e.clientWidth+1}};
    const cash=card('money'),bank=card('bank'),tabs=[...document.querySelectorAll('#profile-view-tabs button')];
    const selected=tabs.find(e=>e.getAttribute('aria-selected')==='true');
    return {cash,bank,panel:rect(p),expectedCash:format(s.character.money),expectedBank:format(s.character.bank),
      columns:getComputedStyle(p.querySelector('.status-main')).gridTemplateColumns.split(' ').length,
      tabs:tabs.map(e=>({height:rect(e).height,visible:e.checkVisibility()})),selected:selected?.id,
      underline:getComputedStyle(selected).borderBottomWidth,
      body:value('body-energy').textContent,brain:value('brain-energy').textContent,
      expectedBody:s.character.bodyEnergy+' / '+s.maxBodyEnergy,
      expectedBrain:s.character.brainEnergy+' / '+s.maxBrainEnergy,
      count:['money','bank','body-energy','brain-energy'].map(id=>document.querySelectorAll('#'+id).length)};
  })()`);
  assert.equal(a.cash.text,a.expectedCash);assert.equal(a.bank.text,a.expectedBank);
  assert.equal(a.body,a.expectedBody);assert.equal(a.brain,a.expectedBrain);
  assert.deepEqual(a.count,[1,1,1,1],"single status data authority");
  assert.equal(a.columns,2);
  for(const c of [a.cash,a.bank]){
    assert.ok(c.visible&&c.inside&&c.overflow&&c.rect.width>0&&c.rect.height>0,JSON.stringify(c));
    assert.equal(c.display,"grid");assert.equal(c.radius,"7px");
    assert.ok(c.rect.left>=a.panel.left&&c.rect.right<=a.panel.right+1);
  }
  assert.ok(Math.abs(a.cash.rect.top-a.bank.rect.top)<=1&&a.cash.rect.right<=a.bank.rect.left,"two original-style asset cards");
  assert.equal(a.selected,"profile-tab-status");assert.equal(a.underline,"3px");
  assert.equal(a.tabs.length,3);assert.ok(a.tabs.every(t=>t.visible&&t.height>=44));
}
// All information remains on the existing status panel, with only native disclosure.
async function assertResidentDetails(cdp){
  const snapshot=()=>evaluate(cdp,`(async()=>{
    const s=await(await fetch('/api/state')).json(),e=id=>document.getElementById(id);
    const visible=id=>e(id).checkVisibility({contentVisibilityAuto:true,visibilityProperty:true});
    const d=document.querySelector('#player-summary .status-details'),work=e('work'),r=work.getBoundingClientRect();
    const action=work.parentElement.getBoundingClientRect();
    const xp=s.currentJob?Math.max(0,s.character.jobExperience??0)%100:0;
    const f=[...e('solo-time-panel').querySelectorAll('button[data-advance]')];
    return {open:d.open,measure:visible('measurements'),physique:visible('physique-status'),
      measurements:e('measurements').textContent,expectedMeasurements:s.character.height+' 公分／'+s.character.weight+' 公斤',
      detail:visible('health-status'),health:e('health-status').textContent,
      expectedHealth:(s.health?.name??'未知')+(s.health?'（指數 '+s.health.index+'）':''),
      progress:e('job-level-progress').hidden,hasJob:!!s.currentJob,xp:e('job-level-bar').value,expectedXp:xp,
      workHeight:r.height,full:Math.abs(r.width-action.width)<=1,
      cooldown:visible('cooldown'),salary:visible('work-payday-status'),
      order:!!(work.compareDocumentPosition(e('measurements'))&Node.DOCUMENT_POSITION_FOLLOWING),
      solo:s.mode==='solo',timeHidden:e('solo-time-panel').hidden,
      advances:f.map(b=>({key:b.dataset.advance,height:b.getBoundingClientRect().height,visible:b.checkVisibility()}))};
  })()`);
  const a=await snapshot();
  assert.ok(!a.open&&a.measure&&a.physique&&!a.detail&&a.cooldown&&a.salary&&a.order,JSON.stringify(a));
  assert.equal(a.measurements,a.expectedMeasurements);assert.equal(a.health,a.expectedHealth);
  assert.equal(a.progress,!a.hasJob);assert.equal(a.xp,a.expectedXp);
  assert.ok(a.workHeight>=44&&a.full,JSON.stringify(a));
  assert.equal(a.timeHidden,!a.solo);assert.deepEqual(a.advances.map(b=>b.key),["5m","30m","1h","1d"]);
  assert.ok(a.advances.every(b=>a.solo?b.visible&&b.height>=44:!b.visible));
  await click(cdp,"#player-summary .status-details>summary");
  const b=await snapshot();
  assert.ok(b.open&&b.detail&&b.measure&&b.physique&&b.cooldown&&b.salary,JSON.stringify(b));
  assert.equal(b.health,b.expectedHealth);
  await click(cdp,"#player-summary .status-details>summary");
  const c=await snapshot();
  assert.ok(!c.open&&!c.detail&&c.measure&&c.physique&&c.cooldown&&c.salary,JSON.stringify(c));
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
// A #146: test the real energy display, not a second gameplay calculation.
async function assertResidentEnergyPhase(cdp,mode,phase,width){
  const readings=await evaluate(cdp,`["body","brain"].map(kind=>{
    const number=document.getElementById(kind+"-energy");
    const bar=document.getElementById(kind+"-energy-bar");
    const compact=document.getElementById("compact-"+kind+"-bar");
    const [current,max]=number.textContent.split("/").map(Number);
    const r=bar.getBoundingClientRect(),row=number.parentElement.getBoundingClientRect();
    return {kind,current,max,value:bar.value,compact:compact.value,
      number:number.textContent,compactNumber:document.getElementById("compact-"+kind+"-energy").textContent,
      count:document.querySelectorAll("#"+kind+"-energy-bar").length,
      width:r.width,height:r.height,visible:bar.checkVisibility(),maxValue:bar.max,
      compactHeight:parseFloat(getComputedStyle(compact).height),
      label:bar.getAttribute("aria-label"),fits:r.left>=row.left-1&&r.right<=row.right+1};
  })`);
  for(const x of readings){
    assert.ok(Number.isFinite(x.current)&&Number.isFinite(x.max)&&x.max>0,JSON.stringify(x));
    assert.equal(x.number,x.compactNumber);
    assert.equal(x.count,1);assert.equal(x.maxValue,100);
    assert.equal(x.value,Math.max(0,Math.min(100,x.current/x.max*100)));
    assert.equal(x.value,x.compact);assert.ok(x.visible&&x.width>0&&x.fits,JSON.stringify(x));
    assert.equal(x.height,4);assert.equal(x.compactHeight,8);
    assert.equal(x.label,x.kind==="body"?"身體能量比例":"頭腦能量比例");
  }
  console.log("A146_ENERGY_PHASE "+JSON.stringify({mode,phase,width,readings,human:false}));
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
          const enhanced=await evaluate(cdp,"document.querySelector('#auth').dataset.authTabs==='true'");
          let controls=[];
          if(enhanced){
            // Keep every original size/radius assertion; open both real panels.
            for(const [link,id] of [["#landing-login-link","login-form"],["#landing-register-link","register-form"]]){
              await click(cdp,link);
              const visible=await evaluate(cdp,`[...document.getElementById(${JSON.stringify(id)}).querySelectorAll('input,button[type=submit]')].map(e=>({height:e.getBoundingClientRect().height,radius:getComputedStyle(e).borderRadius}))`);
              assert.equal(visible.length,3);
              controls.push(...visible);
            }
            await click(cdp,"#landing-login-link");
            await top(cdp);
          }else{
            controls=await evaluate(cdp,`[...document.querySelectorAll('#auth input,#auth button[type=submit]')].map(e=>({height:e.getBoundingClientRect().height,radius:getComputedStyle(e).borderRadius}))`);
          }
          assert.equal(controls.length,6);
          for(const c of controls){assert.ok(c.height>=44);assert.equal(c.radius,"7px");}
        }
      }
    }
    await capture(cdp,mode+"-"+screen+"-"+phase+"-"+width,manifest);
    if(screen==="game"){
      if(VARIANT==="after"){await assertResidentCards(cdp);await assertResidentDetails(cdp);await assertResidentEnergyPhase(cdp,mode,phase,width);}
      await evaluate(cdp,"document.querySelector('#money').scrollIntoView({behavior:'instant',block:'center'});true");
      await pause(250);
      await capture(cdp,mode+"-resident-"+phase+"-"+width,manifest);
    }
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
// Native disclosure only: live journey and editing authorities are untouched.
async function assertTownDisclosures(cdp,solo){
  const groups=[
    ["town-rail-options",["station-status"],["towns"]],
    ["town-road-options",["road-travel-status","road-travel-quote","road-travel-arrive","road-travel-result"],["road-travel-to","road-travel-vehicle","road-travel-start"]],
    ...(solo?[["town-edit-options",["map-edit-toggle","map-edit-status","map-edit-feedback"],["map-palette"]]]:[])
  ];
  for(const [width,height] of [[1440,900],[375,812]]){
    await viewport(cdp,width,height);
    for(const [id,always,controls] of groups){
      const snapshot=()=>evaluate(cdp,`(()=>{const visible=id=>document.getElementById(id).checkVisibility({contentVisibilityAuto:true,visibilityProperty:true});return {open:document.getElementById(${JSON.stringify(id)}).open,always:${JSON.stringify(always)}.map(visible),controls:${JSON.stringify(controls)}.map(visible)}})()`);
      const closed=await snapshot();
      assert.equal(closed.open,false,"original default collapsed: "+id);
      assert.ok(closed.always.every(Boolean)&&closed.controls.every(v=>!v),JSON.stringify(closed));
      await click(cdp,"#"+id+">summary");
      const opened=await snapshot();
      assert.equal(opened.open,true);
      assert.ok(opened.always.every(Boolean)&&opened.controls.every(Boolean),"planning controls accessible: "+id);
      await click(cdp,"#"+id+">summary");
      const again=await snapshot();
      assert.equal(again.open,false);
      assert.ok(again.always.every(Boolean)&&again.controls.every(v=>!v),"status remains visible when collapsed: "+id);
    }
    if(solo){
      await click(cdp,"#map-edit-toggle");
      assert.ok(await evaluate(cdp,"document.querySelector('#town-edit-options').open&&document.querySelector('#map-edit-status').textContent.includes('編輯中')"),"editing opens palette");
      await click(cdp,"#town-edit-options>summary");
      const active=await evaluate(cdp,`(()=>{const d=document.querySelector('#town-edit-options');return {closed:!d.open,editing:document.querySelector('#map-edit-toggle').checked,status:document.querySelector('#map-edit-status').textContent,visible:document.querySelector('#map-edit-status').checkVisibility({contentVisibilityAuto:true,visibilityProperty:true})}})()`);
      assert.ok(active.closed&&active.editing&&active.visible&&active.status.includes("編輯中"),JSON.stringify(active));
      await click(cdp,"#map-edit-toggle");
      assert.ok(await evaluate(cdp,"!document.querySelector('#town-edit-options').open&&!document.querySelector('#map-edit-toggle').checked&&document.querySelector('#map-edit-status').textContent.includes('瀏覽模式')"));
    }else assert.equal(await evaluate(cdp,"document.querySelector('#map-editor').hidden"),true);
  }
  await viewport(cdp,1440,900);
  await top(cdp);
}
// U5d: existing house catalog and selected real map lot, with native controls.
// No manufactured house or balance. Build/remodel/sale authority and previous tests stay intact.
async function housingOffice(cdp,mode,manifest){
  await click(cdp,"#facility-tab-house");
  await until(cdp,"!document.querySelector('#facility-pane-house').hidden&&document.querySelector('#house-design').options.length>0","actual housing catalog");
  const choose=async(selector,key,code,value)=>{
    await evaluate(cdp,"document.querySelector("+JSON.stringify(selector)+").focus({preventScroll:true});true");
    assert.equal(await evaluate(cdp,"document.activeElement.id"),selector.slice(1));
    for(const type of ["keyDown","keyUp"])await cdp.send("Input.dispatchKeyEvent",{type,key,code:key,windowsVirtualKeyCode:code});
    await until(cdp,"document.querySelector("+JSON.stringify(selector)+").value==="+JSON.stringify(value),"native housing selection "+selector);
  };
  const check=async(lot=null)=>{
    const a=await evaluate(cdp,`(async()=>{
      const s=await(await fetch('/api/state')).json(),c=s.houseCatalog,e=id=>document.getElementById(id);
      const panel=e('housing-panel'),money=n=>new Intl.NumberFormat('zh-TW').format(n)+' 元';
      const design=c.designs.find(x=>x.id===e('house-design').value),rank=c.interiorOptions.find(x=>String(x.rank)===e('house-interior').value);
      const total=design?.supported&&rank?(c.landWan+design.priceWan+rank.priceWan)*10000:null;
      const p=e('house-payment').value,bounds=panel.getBoundingClientRect();
      const rows=[...e('house-quote').querySelectorAll('div')].map(x=>[x.querySelector('dt').textContent,x.querySelector('dd').textContent]);
      const expected=[['城鎮地價',money(c.landWan*10000)],['房屋外觀',design?.supported?money(design.priceWan*10000):'不支援'],['室內等級',rank?money(rank.priceWan*10000):'請選擇'],['建造總額',total===null?'無法計算':money(total)]];
      const lot=${JSON.stringify(lot)};
      if(lot&&c.canBuild&&total!==null){
        const available=p==='cash'?s.character.money:s.character.bank;
        expected.push(['可用餘額',money(available)]);
        if(available<total)expected.push(['付款狀態','餘額不足']);
      }
      const controls=[...panel.querySelectorAll('button,select,input,summary')].filter(x=>x.checkVisibility());
      return {count:e('house-count').textContent,expectedCount:'一般住宅：'+s.houses.length+' / '+c.maxNormalHouses,
        designs:[...e('house-design').options].map(x=>({id:x.value,disabled:x.disabled})),
        expectedDesigns:c.designs.map(x=>({id:x.id,disabled:!x.supported})),
        ranks:[...e('house-interior').options].map(x=>x.value),expectedRanks:c.interiorOptions.map(x=>String(x.rank)),
        rows,expected,target:e('house-target').textContent,disabled:e('house-submit').disabled,
        expectedDisabled:!c.canBuild||!lot||total===null,
        preview:e('house-preview').getAttribute('src'),expectedPreview:design?.supported?'/legacy-assets/'+design.image:null,
        radius:getComputedStyle(e('house-quote')).borderRadius,
        controls:controls.map(x=>{const r=x.getBoundingClientRect();return {height:r.height,inside:r.left>=bounds.left-1&&r.right<=bounds.right+1}}),
        owned:e('owned-houses').querySelectorAll('.owned-house').length,expectedOwned:s.houses.length,
        history:e('house-events').querySelectorAll('li').length,expectedHistory:(s.houseEvents||[]).length,
        remodel:e('house-remodel-events').querySelectorAll('li').length,expectedRemodel:(s.houseRemodelEvents||[]).length,
        overflow:document.documentElement.scrollWidth>document.documentElement.clientWidth+8};
    })()`);
    assert.equal(a.count,a.expectedCount);assert.deepEqual(a.designs,a.expectedDesigns);
    assert.deepEqual(a.ranks,a.expectedRanks);assert.deepEqual(a.rows,a.expected);
    assert.equal(a.disabled,a.expectedDisabled);assert.equal(a.owned,a.expectedOwned);
    assert.equal(a.history,a.expectedHistory);assert.equal(a.remodel,a.expectedRemodel);
    if(a.expectedPreview)assert.equal(a.preview,a.expectedPreview);
    assert.ok(a.target);
    if(lot)assert.ok(a.target.includes(lot),"actual chosen lot "+a.target);
    if(VARIANT==="after"){
      assert.equal(a.radius,"7px");assert.ok(!a.overflow&&a.controls.length>=5&&a.controls.every(x=>x.height>=44&&x.inside),JSON.stringify(a.controls));
    }
  };
  const choices=await evaluate(cdp,`(async()=>{
    const s=await(await fetch('/api/state')).json(),c=s.houseCatalog;
    const lots=s.map.cells.map((x,i)=>({raw:x.raw,index:i})).filter(x=>['空地','空地2','空地3','空地4'].includes(x.raw));
    return {lot:lots[0]?.index??null,ranks:c.interiorOptions.map(x=>String(x.rank)),designs:c.designs.filter(x=>x.supported).map(x=>x.id)};
  })()`);
  assert.ok(choices.ranks.length>=2&&choices.designs.length>0);
  await check();
  let lot=null;
  if(choices.lot!==null){
    lot="ABCDEFGHIJKL"[Math.floor(choices.lot/16)]+(choices.lot%16+1);
    await click(cdp,"#town-map button.map-cell:nth-of-type("+(choices.lot+1)+")");
    await until(cdp,"!document.querySelector('#facility-pane-house').hidden&&document.querySelector('#house-target').textContent.includes("+JSON.stringify(lot)+")","real map lot");
  }
  for(const [width,height] of SIZES){
    await viewport(cdp,width,height);
    await choose("#house-interior","Home",36,choices.ranks[0]);
    await choose("#house-payment","Home",36,"cash");
    await check(lot);
    await evaluate(cdp,"document.querySelector('#house-preview').scrollIntoView({behavior:'instant',block:'center'});true");
    await until(cdp,"document.querySelector('#house-preview').complete&&document.querySelector('#house-preview').naturalWidth>0","original house image decoded");
    await capture(cdp,mode+"-housing-quote-"+width,manifest);
    await choose("#house-interior","End",35,choices.ranks.at(-1));
    await choose("#house-payment","End",35,"bank");
    await check(lot);
    await evaluate(cdp,"document.querySelector('#house-quote').scrollIntoView({behavior:'instant',block:'center'});true");
    await capture(cdp,mode+"-housing-bank-quote-"+width,manifest);
  }
  const history="#housing-panel .history-details>summary";
  await click(cdp,history);
  assert.ok(await evaluate(cdp,"document.querySelector('#housing-panel .history-details').open&&document.querySelector('#house-events').checkVisibility()&&document.querySelector('#house-remodel-events').checkVisibility()"));
  await check(lot);
  await click(cdp,history);
  assert.equal(await evaluate(cdp,"document.querySelector('#housing-panel .history-details').open"),false);
  await choose("#house-payment","Home",36,"cash");
  await choose("#house-interior","Home",36,choices.ranks[0]);await check(lot);
  console.log("U5D_HOUSING "+JSON.stringify({mode,lot,realCatalog:true,designs:choices.designs.length,quote:true,history:true,widths:[1440,768,375],human:false,transactions:false}));
  await viewport(cdp,1440,900);await top(cdp);
}
// U5e: real catalog, native controls and true unavailable store state.
// The isolated solo test may explicitly create the Web starter map via the
// product's existing player action, never as an original historical map.
async function retailOffice(cdp,mode,manifest){
  let starter=false;
  if(mode==="solo"&&await evaluate(cdp,"!document.querySelector('#solo-starter-town').hidden")){
    const native=cdp.expectConfirm("這不是遺失的原版地圖");
    await Promise.all([native,click(cdp,"#solo-starter-create")]);
    console.log("U5E_STARTER_NATIVE_CONFIRM accepted");
    await until(cdp,"document.querySelector('#solo-starter-town').hidden&&!document.querySelector('#solo-play-guide').hidden","player-selected Web starter map");
    await closeResult(cdp);starter=true;
  }
  await click(cdp,"#facility-tab-shops");
  await until(cdp,"!document.querySelector('#facility-pane-shops').hidden&&document.querySelector('#retail-status').textContent.length>0","real retail availability");
  const check=async()=>{
    const a=await evaluate(cdp,`(async()=>{
      const s=await(await fetch('/api/state')).json(),p=document.querySelector('#retail-panel'),
        sel=document.querySelector('#retail-shop-select'),search=document.querySelector('#retail-search').value.trim().toLocaleLowerCase('zh-TW');
      const tr=await import('/static/retail-item-translations.js'),money=n=>new Intl.NumberFormat('zh-TW').format(n)+' 元';
      const goods=(s.retailGoods||[]).filter(x=>x.shop===sel.value&&[x.name,tr.displayRetailItemName(x.name),x.category,tr.displayRetailItemCategory(x.category)].some(v=>v.toLocaleLowerCase('zh-TW').includes(search)));
      const bounds=p.getBoundingClientRect(),rows=[...p.querySelectorAll('.shop-product-row')];
      const controls=[...p.querySelectorAll('#retail-shop-select,#retail-search,.explain>summary,.shop-detail-toggle,.shop-product-name,.shop-checkout select,.shop-checkout>button')];
      const checked=p.querySelector('input[type=radio]:checked'),chosen=goods.find(x=>x.sku===checked?.value);
      const q=p.querySelector('.shop-checkout select'),buy=p.querySelector('.shop-checkout>button'),quote=p.querySelector('.shop-checkout p');
      const total=chosen?chosen.price*Number(q.value):0;
      const card=p.querySelector('.shop-checkout label:nth-child(2) select')?.value;
      const available=card?.startsWith('card:')?s.character.bank:s.character.money;
      return {shop:sel.value,choices:s.retailAvailable||[],options:[...sel.options].map(x=>({id:x.value,disabled:x.disabled})),
        expectedOptions:[...sel.options].map(x=>({id:x.value,disabled:!(s.retailAvailable||[]).includes(x.value)})),
        mapSource:s.map.source,rows:rows.map(row=>({sku:row.querySelector('input').value,name:row.querySelector('label').textContent,
        disabled:row.querySelector('input').disabled,price:row.querySelector('.shop-price').textContent,stock:row.querySelector('.shop-stock').textContent})),
        expected:goods.map(x=>({sku:x.sku,name:tr.displayRetailItemName(x.name),disabled:x.stock<=0,price:money(x.price),
        stock:(x.stock<=0?'售完':'庫存 '+x.stock)+'｜耐久 '+x.durability+x.unit})),
        candidate:goods.find(x=>x.stock>0)?.sku??null,chosen:chosen?.sku??null,
        expectedDisabled:!chosen||chosen.stock<Number(q?.value)||total>available,
        disabled:buy?.disabled??null,quote:quote?.textContent??'',total:money(total),
        count:document.querySelector('#retail-purchases').querySelectorAll('li').length,
        expectedCount:(s.retailPurchases||[]).filter(x=>x.shop!=='vending').length,
        radius:getComputedStyle(document.querySelector('#retail-status')).borderLeftWidth,
        controls:controls.map(x=>{const r=x.getBoundingClientRect();return {height:r.height,inside:r.left>=bounds.left-1&&r.right<=bounds.right+1}}),
        overflow:document.documentElement.scrollWidth>document.documentElement.clientWidth+8,
        status:document.querySelector('#retail-status').textContent,empty:document.querySelector('#retail-items').textContent};
    })()`);
    assert.deepEqual(a.options,a.expectedOptions);assert.deepEqual(a.rows,a.expected);assert.equal(a.count,a.expectedCount);
    if(a.choices.length){assert.ok(a.choices.includes(a.shop));assert.match(a.status,/符合搜尋的商品/);}
    else {assert.match(a.status,/沒有已配置的百貨店/);assert.match(a.empty,/尚無可進入的百貨店/);assert.equal(a.rows.length,0);}
    if(a.rows.length){assert.equal(a.disabled,a.expectedDisabled);if(a.chosen)assert.ok(a.quote.includes(a.total));}
    if(VARIANT==="after"){assert.equal(a.radius,"3px");assert.ok(!a.overflow&&a.controls.every(x=>x.height>=44&&x.inside),JSON.stringify(a.controls.filter(x=>x.height<44||!x.inside)));}
    return a;
  };
  const clear=async()=>{
    for(const [key,code,modifiers] of [["a","KeyA",2],["Backspace","Backspace",0]])for(const type of ["keyDown","keyUp"])
      await cdp.send("Input.dispatchKeyEvent",{type,key,code,modifiers,windowsVirtualKeyCode:key==="a"?65:8});
    await until(cdp,"document.querySelector('#retail-search').value===''","clear native retail search");
  };
  let a=await check();
  if(starter)assert.equal(a.mapSource,"web-solo-starter");
  if(mode==="solo")assert.ok(a.rows.length>0&&a.candidate,"real solo retail shelf");
  const selected=a.candidate;
  const radio=selected?'#retail-items input[type=radio][value='+JSON.stringify(selected)+']':null;
  if(radio){
    const productLabel=await evaluate(cdp,"document.querySelector("+JSON.stringify(radio)+").closest('label').textContent");
    await type(cdp,"#retail-search",productLabel);
    await until(cdp,"Boolean(document.querySelector("+JSON.stringify(radio)+"))","translated real product search");
    await check();await clear();
    await click(cdp,radio);assert.equal((await check()).chosen,selected);
  }
  for(const [width,height] of SIZES){
    await viewport(cdp,width,height);a=await check();
    await evaluate(cdp,"document.querySelector('#retail-panel #retail-status').scrollIntoView({behavior:'instant',block:'center'});true");
    await capture(cdp,mode+"-retail-shelf-"+width,manifest);
    if(radio){
      const toggle='#retail-items .shop-product-row:has(input[value='+JSON.stringify(selected)+']) .shop-detail-toggle';
      await click(cdp,toggle);
      const d=await evaluate(cdp,`(()=>{const b=document.querySelector(${JSON.stringify(toggle)}),row=document.getElementById(b.getAttribute('aria-controls'));return {open:b.getAttribute('aria-expanded'),visible:row.checkVisibility(),lines:[...row.querySelectorAll('.retail-item-effects p')].map(x=>x.textContent)}})()`);
      assert.equal(d.open,"true");assert.ok(d.visible&&d.lines.length===6&&d.lines[5].includes("Web 生效狀態"));
      await capture(cdp,mode+"-retail-detail-"+width,manifest);
      await click(cdp,toggle);
      assert.equal(await evaluate(cdp,"document.querySelector("+JSON.stringify(toggle)+").getAttribute('aria-expanded')"),"false");
      await evaluate(cdp,"document.querySelector('#retail-items .shop-checkout').scrollIntoView({behavior:'instant',block:'center'});true");
      await capture(cdp,mode+"-retail-checkout-"+width,manifest);
    }
  }
  await type(cdp,"#retail-search","U5E_NO_MATCH_9C7D");
  assert.equal((await check()).rows.length,0);await clear();await check();
  console.log("U5E_RETAIL "+JSON.stringify({mode,starter,source:a.mapSource,choices:a.choices,rows:a.rows.length,selected,search:true,details:!!selected,widths:[1440,768,375],transactions:false,human:false}));
  await viewport(cdp,1440,900);await top(cdp);
}
// U5c: compare the real two daily menus with the server DTO, including
// unavailable reasons. Use native select keys and the original disclosure.
// The existing meal purchase/stock/cooldown/reload browser test stays intact.
async function diningOffice(cdp,mode,manifest){
  await click(cdp,"#facility-tab-dining");
  await until(cdp,"!document.querySelector('#facility-pane-dining').hidden&&document.querySelectorAll('#meal-list .training-tile').length>0","actual dining menu");
  const menu="#meal-menu",summary="#dining-panel .explain>summary";
  const select=async(key,code,value)=>{
    await evaluate(cdp,"document.querySelector('#meal-menu').focus({preventScroll:true});true");
    assert.equal(await evaluate(cdp,"document.activeElement.id"),"meal-menu");
    for(const type of ["keyDown","keyUp"])
      await cdp.send("Input.dispatchKeyEvent",{type,key,code:key,windowsVirtualKeyCode:code});
    await until(cdp,"document.querySelector('#meal-menu').value==="+JSON.stringify(value),"native dining menu "+value);
  };
  const check=async menuName=>{
    const a=await evaluate(cdp,`(async()=>{
      const s=await(await fetch('/api/state')).json(),panel=document.querySelector('#dining-panel');
      const rows=[...panel.querySelectorAll('#meal-list .training-tile')];
      const money=n=>new Intl.NumberFormat('zh-TW').format(n)+' 元';
      const expected=s.meals.filter(x=>x.menu===document.querySelector('#meal-menu').value);
      const bounds=panel.getBoundingClientRect();
      const buttons=rows.map(x=>x.querySelector('button'));
      return {menu:document.querySelector('#meal-menu').value,
        day:document.querySelector('#meal-menu-day').textContent,expectedDay:s.mealMenuDay,
        status:document.querySelector('#meal-status').textContent,
        rows:rows.map(x=>({name:x.querySelector('strong').textContent,
          desc:x.querySelector('p.small').textContent,disabled:x.querySelector('button').disabled,
          reason:x.querySelector('.training-blocked')?.textContent||""})),
        expected:expected.map(x=>({name:x.name,
          desc:'餐費：'+money(x.price)+'，熱量：'+x.calories+'，體重預計增加 '+(x.calories/1000).toFixed(2)+' 公斤，剩餘 '+x.stock+' 份',
          disabled:!!x.reason,reason:x.reason||""})),
        heights:[document.querySelector('#meal-menu'),panel.querySelector('.explain>summary'),...buttons].map(x=>x.getBoundingClientRect().height),
        radius:rows.length?getComputedStyle(rows[0]).borderRadius:"",
        contained:buttons.every(x=>{const r=x.getBoundingClientRect();return r.left>=bounds.left-1&&r.right<=bounds.right+1})};
    })()`);
    assert.equal(a.menu,menuName);assert.ok(a.expected.length>0&&a.expected.length<=30);
    assert.deepEqual(a.rows,a.expected);assert.ok(a.day.startsWith(a.expectedDay)&&a.status);
    if(VARIANT==="after"){
      assert.equal(a.radius,"8px");assert.ok(a.heights.every(h=>h>=44)&&a.contained,JSON.stringify(a.heights));
    }
  };
  for(const [width,height] of SIZES){
    await viewport(cdp,width,height);
    await select("Home",36,"main");await check("main");
    await evaluate(cdp,"document.querySelector('#dining-panel #meal-menu').scrollIntoView({behavior:'instant',block:'center'});true");
    await pause(250);await capture(cdp,mode+"-dining-main-"+width,manifest);
    await select("End",35,"second");await check("second");
    await evaluate(cdp,"document.querySelector('#dining-panel #meal-menu').scrollIntoView({behavior:'instant',block:'center'});true");
    await pause(250);await capture(cdp,mode+"-dining-second-"+width,manifest);
  }
  await click(cdp,summary);assert.equal(await evaluate(cdp,"document.querySelector('#dining-panel .explain').open"),true);
  await click(cdp,summary);assert.equal(await evaluate(cdp,"document.querySelector('#dining-panel .explain').open"),false);
  await select("Home",36,"main");await check("main");
  await viewport(cdp,1440,900);await top(cdp);
}
// U5a: real job office filter/disclosure, live server eligibility and touch controls.
// No synthetic job/actor or application; the existing work/HTTP tests remain intact.
async function jobOffice(cdp,mode,manifest){
  await click(cdp,'#facility-shortcuts button[data-facility="jobs-panel"]');
  await until(cdp,"document.querySelector('#jobs-panel').checkVisibility()&&document.querySelectorAll('#jobs .job').length>0","real job office");
  for(const [width,height] of SIZES){
    await viewport(cdp,width,height);
    const result=await evaluate(cdp,`(async()=>{const s=await(await fetch('/api/state')).json();
      const rows=[...document.querySelectorAll('#jobs .job')],r=e=>e.getBoundingClientRect(),
      controls=['job-search','job-filter','salary-payment'].map(id=>r(document.getElementById(id)).height);
      return {count:rows.length,expected:s.jobs.length,controls,
        disabled:rows.map(x=>x.querySelector('button').disabled),
        expectedDisabled:s.jobs.map(j=>!!j.reason||j.key===s.character.jobId),
        names:rows.map(x=>x.querySelector('.job-main > span').textContent),
        expectedNames:s.jobs.map(j=>j.name+(j.rank>1?'*'.repeat(j.rank-1):'')+(j.translated?'':'（未翻譯）')),
        firstHeight:r(rows[0].querySelector('button')).height,
        summaryHeight:r(rows[0].querySelector('summary')).height,
        radius:getComputedStyle(rows[0]).borderRadius,
        salary:document.querySelector('#salary-payment').value,expectedSalary:s.character.salaryPayment==='bank'?'bank':'cash'};
    })()`);
    assert.equal(result.count,result.expected);assert.deepEqual(result.disabled,result.expectedDisabled);
    assert.deepEqual(result.names,result.expectedNames);assert.equal(result.salary,result.expectedSalary);
    if(VARIANT==="after"){
      assert.ok(result.controls.every(h=>h>=44)&&result.firstHeight>=44&&result.summaryHeight>=44,JSON.stringify(result.controls));
      assert.equal(result.radius,"8px");
    }
    await click(cdp,"#jobs .job:first-child summary");
    assert.ok(await evaluate(cdp,"document.querySelector('#jobs .job:first-child details').open&&document.querySelector('#jobs .job:first-child .job-finance').checkVisibility()"));
    await capture(cdp,mode+"-jobs-"+width,manifest);
    await click(cdp,"#jobs .job:first-child summary");
    assert.equal(await evaluate(cdp,"document.querySelector('#jobs .job:first-child details').open"),false);
  }
  await type(cdp,"#job-search","U5A_NO_MATCH_94AC");
  await until(cdp,"document.querySelector('#jobs').textContent.includes('沒有符合條件的職業。')","real search empty");
  assert.equal(await evaluate(cdp,"document.querySelectorAll('#jobs .job').length"),0);
  await cdp.send("Input.dispatchKeyEvent",{type:"keyDown",key:"a",code:"KeyA",modifiers:2,windowsVirtualKeyCode:65});
  await cdp.send("Input.dispatchKeyEvent",{type:"keyUp",key:"a",code:"KeyA",modifiers:2,windowsVirtualKeyCode:65});
  await cdp.send("Input.dispatchKeyEvent",{type:"keyDown",key:"Backspace",code:"Backspace",windowsVirtualKeyCode:8});
  await cdp.send("Input.dispatchKeyEvent",{type:"keyUp",key:"Backspace",code:"Backspace",windowsVirtualKeyCode:8});
  await until(cdp,"document.querySelector('#job-search').value===''&&document.querySelectorAll('#jobs .job').length>0","clear search restores jobs");
  await viewport(cdp,1440,900);await top(cdp);
}
// U5b: existing bank forms, state projection and native disclosure in both modes.
async function bankOffice(cdp,mode,manifest){
  const snapshot=()=>evaluate(cdp,`(async()=>{
    const s=await(await fetch('/api/state')).json(),e=id=>document.getElementById(id);
    const format=n=>new Intl.NumberFormat('zh-TW').format(n)+' 元';
    const panel=e('bank-panel'),adv=panel.querySelector('.bank-advanced');
    const controls=[...panel.querySelectorAll('input,select,button,summary')].filter(x=>x.checkVisibility());
    const bounds=panel.getBoundingClientRect();
    const rows=(s.bankLedger||[]).filter(x=>e('bank-ledger-filter').value==='all'||x.type===e('bank-ledger-filter').value);
    return {cash:s.character.money,bank:s.character.bank,shownCash:e('bank-available-cash').textContent,
      shownBank:e('bank-available-balance').textContent,expectedCash:format(s.character.money),
      expectedBank:format(s.character.bank),term:e('term-balance').textContent,
      expectedTerm:'目前定期存款：'+format(s.bankAccount.termBalance),
      transferHidden:e('bank-transfer-panel').hidden,termDisabled:e('term-cancel').disabled,
      expectedTermDisabled:s.bankAccount.termBalance<=0,loanHidden:e('loan-borrow-form').hidden,
      payoffHidden:e('loan-payoff').hidden,active:!!s.bankLoan?.active,
      plans:[...e('loan-plan').options].map(x=>x.value),expectedPlans:(s.bankLoan?.plans||[]).map(x=>String(x.payments)),
      rows:panel.querySelectorAll('.bank-ledger-list li').length,expectedRows:rows.length,
      empty:e('bank-ledger-list').textContent.includes('目前沒有符合條件的銀行交易紀錄。'),
      tax:e('bank-tax-status').textContent,interest:e('bank-interest-day').textContent,open:adv.open,
      balanceRadius:getComputedStyle(panel.querySelector('.bank-current-balances>div')).borderRadius,
      heights:controls.map(x=>x.getBoundingClientRect().height),
      contained:controls.every(x=>{const r=x.getBoundingClientRect();return r.left>=bounds.left-1&&r.right<=bounds.right+1}),
      overflow:document.documentElement.scrollWidth>document.documentElement.clientWidth+8};
  })()`);
  const check=async open=>{
    const a=await snapshot();
    assert.equal(a.shownCash,a.expectedCash);assert.equal(a.shownBank,a.expectedBank);
    assert.equal(a.term,a.expectedTerm);assert.equal(a.transferHidden,mode!=='multi');
    assert.equal(a.termDisabled,a.expectedTermDisabled);assert.equal(a.loanHidden,a.active);
    assert.equal(a.payoffHidden,!a.active);assert.deepEqual(a.plans,a.expectedPlans);
    assert.equal(a.rows,a.expectedRows);assert.equal(a.empty,a.expectedRows===0);
    assert.equal(a.open,open);assert.ok(a.tax&&a.interest);
    if(VARIANT==="after"){
      assert.equal(a.balanceRadius,"7px");
      assert.ok(a.heights.length>=4&&a.heights.every(h=>h>=44)&&a.contained&&!a.overflow,JSON.stringify(a));
    }
    return a;
  };
  const disclosure="#bank-panel .bank-advanced>summary";
  const amount='#bank-form [name="amount"]';
  for(const [width,height] of SIZES){
    await viewport(cdp,width,height);
    await check(false);
    await evaluate(cdp,"document.querySelector('#bank-panel .bank-current-balances').scrollIntoView({behavior:'instant',block:'center'});true");
    await pause(250);await capture(cdp,mode+"-bank-"+width,manifest);
    await click(cdp,disclosure);await check(true);
    await capture(cdp,mode+"-bank-advanced-"+width,manifest);
    await click(cdp,disclosure);await check(false);
  }
  // Controlled real player form at the narrow viewport, not a direct API mutation.
  const before=await check(false);
  assert.ok(before.cash>=100,"new resident has funds for ordinary deposit");
  await type(cdp,amount,"100");
  await click(cdp,'#bank-form button[value="deposit"]');
  await until(cdp,"document.querySelector('#result-dialog')?.open&&document.querySelector('#result-dialog-message')?.textContent.includes('存款完成')","real bank deposit receipt");
  await closeResult(cdp);await bankTab(cdp);
  const deposited=await check(false);
  assert.equal(deposited.cash,before.cash-100);assert.equal(deposited.bank,before.bank+100);
  // The form may retain its amount after rendering: use a real keyboard replacement.
  await click(cdp,amount);
  await cdp.send("Input.dispatchKeyEvent",{type:"keyDown",key:"a",code:"KeyA",modifiers:2,windowsVirtualKeyCode:65});
  await cdp.send("Input.dispatchKeyEvent",{type:"keyUp",key:"a",code:"KeyA",modifiers:2,windowsVirtualKeyCode:65});
  await cdp.send("Input.insertText",{text:"100"});
  assert.equal(await evaluate(cdp,"document.querySelector('#bank-form [name=amount]').value"),"100");
  await click(cdp,'#bank-form button[value="withdraw"]');
  await until(cdp,"document.querySelector('#result-dialog')?.open&&document.querySelector('#result-dialog-message')?.textContent.includes('提款完成')","real bank withdrawal receipt");
  await closeResult(cdp);await bankTab(cdp);
  const withdrawn=await check(false);
  assert.equal(withdrawn.cash,before.cash);assert.equal(withdrawn.bank,before.bank);
  await click(cdp,disclosure);
  const ledger=await check(true);assert.ok(ledger.rows>=2,"real ordinary ledger records");
  await evaluate(cdp,"document.querySelector('#bank-ledger-filter').scrollIntoView({behavior:'instant',block:'center'});true");
  await pause(250);await capture(cdp,mode+"-bank-ledger-375",manifest);
  // Use the native select with real Chrome keyboard events; do not assign its value
  // or dispatch a synthetic change event. Focus is checked before operating it.
  const filter='#bank-ledger-filter';
  await evaluate(cdp,"document.querySelector('#bank-ledger-filter').focus({preventScroll:true});true");
  assert.equal(await evaluate(cdp,"document.activeElement.id"),"bank-ledger-filter");
  const choose=async(key,code,value)=>{
    await cdp.send("Input.dispatchKeyEvent",{type:"keyDown",key,code:key,windowsVirtualKeyCode:code});
    await cdp.send("Input.dispatchKeyEvent",{type:"keyUp",key,code:key,windowsVirtualKeyCode:code});
    await until(cdp,"document.querySelector('#bank-ledger-filter').value==="+JSON.stringify(value),"native bank ledger filter "+value);
    const result=await check(true);
    assert.equal(result.cash,before.cash);assert.equal(result.bank,before.bank);
    return result;
  };
  const ordinary=await choose("ArrowDown",40,"ordinary");
  assert.ok(ordinary.rows>=2,"ordinary deposit and withdrawal remain visible");
  assert.ok(await evaluate(cdp,"[...document.querySelectorAll('#bank-ledger-list li')].every(e=>e.textContent.includes('｜普通存款｜'))"));
  const term=await choose("End",35,"term");
  assert.equal(term.rows,0);assert.equal(term.empty,true);assert.equal(term.expectedTermDisabled,true);
  await capture(cdp,mode+"-bank-ledger-term-empty-375",manifest);
  const restored=await choose("Home",36,"all");
  assert.equal(restored.rows,ledger.rows);assert.equal(restored.empty,false);
  await click(cdp,disclosure);await check(false);
  await viewport(cdp,1440,900);await top(cdp);
}
async function bankTab(cdp){
  if(VARIANT==="after"){
    await click(cdp,'#facility-shortcuts button[data-facility="bank-panel"]');
    await until(cdp,"document.querySelector('#facility-pane-bank')?.hidden===false","town shortcut opens existing bank pane");
  }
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
test("U1 真 Chrome：單機／多人三視埠、原版五時段、實際快轉及截圖證據",{
  timeout:240000
},async()=>{
  const root=mkdtempSync(join(tmpdir(),"town-u1-visual-"));
  const manifest=[];
  if(CAPTURE)mkdirSync(CAPTURE,{recursive:true});
  let web=null,chrome=null;
  try{
    const dir=join(root,"solo");
    web=await startWeb(dir,"solo");
    const midnight=Math.floor((Date.now()+8*3600000)/86400000)*86400000-8*3600000+86400000;
    const at=(h,m)=>midnight+(h*60+m)*60000;
    seedClock(dir,at(6,55));
    chrome=await openChrome(join(root,"solo-profile"));
    await chrome.send("Page.enable");await chrome.send("Runtime.enable");
    await chrome.send("Emulation.setTimezoneOverride",{timezoneId:"America/Los_Angeles"});
    await viewport(chrome,1440,900);await navigate(chrome,web.url);
    await until(chrome,"document.querySelector('#landing')?.hidden===false&&document.querySelectorAll('#preview-map .preview-cell').length===192","solo public preview");
    assert.equal((await state(chrome)).zone,"Asia/Taipei");
    await views(chrome,"solo","landing","night","#preview-map",manifest);
    await createResident(chrome,"U視覺居民");
    if(VARIANT==="after")await assertTownDisclosures(chrome,true);
    await assertTheme(chrome,"night","#town-map");
    // Real click and real POST; the initial isolated clock is intentionally
    // a few minutes before the original 07:00 transition.
    const before=await state(chrome);
    assert.equal(expectedPhase(before.ms),"night");
    await click(chrome,'#solo-time-panel button[data-advance="5m"]');
    await until(chrome,"document.documentElement?.dataset.townTime==='morning'","real 5-minute fast-forward crosses 07:00");
    const after=await state(chrome);
    assert.ok(after.ms-before.ms>=300000&&after.ms-before.ms<330000,"server advanced 5 minutes");
    await closeResult(chrome);
    await views(chrome,"solo","game","morning","#town-map",manifest);
    await bankTab(chrome);
    await bankOffice(chrome,"solo",manifest);
    await jobOffice(chrome,"solo",manifest);
    await diningOffice(chrome,"solo",manifest);
    await housingOffice(chrome,"solo",manifest);
    // Other phases use isolated database offsets, followed by an actual
    // document reload and real server snapshot. No direct DOM theme assignment.
    for(const [h,m,phase] of [[10,15,"day"],[16,15,"sunset"],[18,15,"evening"],[22,15,"night"]]){
      seedClock(dir,at(h,m));
      await navigate(chrome,web.url);
      await until(chrome,"document.querySelector('#game')?.hidden===false&&document.querySelectorAll('#town-map button.map-cell').length===192","solo reload "+phase);
      await assertTheme(chrome,phase,"#town-map");
      assert.equal((await state(chrome)).name,"U視覺居民");
      await capture(chrome,"solo-game-"+phase+"-1440",manifest);
      if(VARIANT==="after"){
        for(const [width,height] of SIZES){
          await viewport(chrome,width,height);
          await assertTheme(chrome,phase,"#town-map");
          await assertResidentEnergyPhase(chrome,"solo",phase,width);
          await evaluate(chrome,"document.querySelector('#body-energy-bar').scrollIntoView({behavior:'instant',block:'center'});true");
          await capture(chrome,"solo-energy-"+phase+"-"+width,manifest);
        }
        await viewport(chrome,1440,900);await top(chrome);
      }
    }
    await retailOffice(chrome,"solo",manifest);
    await diceOffice(chrome,"solo",manifest);
    await highLowOffice(chrome,"solo",manifest);
    await donutsOffice(chrome,"solo",manifest);
    await instantLotoOffice(chrome,"solo",manifest);
    await chrome.stop();chrome=null;await web.stop();web=null;

    web=await startWeb(join(root,"multi"),"multi");
    chrome=await openChrome(join(root,"multi-profile"));
    await chrome.send("Page.enable");await chrome.send("Runtime.enable");
    await chrome.send("Emulation.setTimezoneOverride",{timezoneId:"America/Los_Angeles"});
    await viewport(chrome,1440,900);await navigate(chrome,web.url);
    await until(chrome,"document.querySelector('#auth')?.hidden===false&&document.querySelectorAll('#preview-map .preview-cell').length===192","multi public preview");
    await views(chrome,"multi","landing",await assertMultiClock(chrome),"#preview-map",manifest);
    // Use actual keyboard Tab from username to password and verify focus.
    if(await evaluate(chrome,"document.querySelector('#auth').dataset.authTabs==='true'"))
      await click(chrome,"#landing-register-link");
    await click(chrome,'#register-form [name="username"]');
    await chrome.send("Input.dispatchKeyEvent",{type:"keyDown",key:"Tab",code:"Tab",windowsVirtualKeyCode:9});
    await chrome.send("Input.dispatchKeyEvent",{type:"keyUp",key:"Tab",code:"Tab",windowsVirtualKeyCode:9});
    const focus=await evaluate(chrome,`(()=>{const e=document.activeElement,s=getComputedStyle(e);return {name:e.name,form:e.form?.id,visible:e.matches(':focus-visible'),outline:s.outlineStyle,width:parseFloat(s.outlineWidth)};})()`);
    assert.equal(focus.name,"password");assert.equal(focus.form,"register-form");
    assert.equal(focus.visible,true);assert.notEqual(focus.outline,"none");assert.ok(focus.width>=2);
    await type(chrome,'#register-form [name="username"]',"u1visual");
    await type(chrome,'#register-form [name="password"]',"u1-test-password");
    await click(chrome,'#register-form button[type="submit"]');
    await until(chrome,CREATE_FORM_READY_EXPRESSION,"multi registered");
    await closeResult(chrome);
    await createResident(chrome,"U多人居民");
    if(VARIANT==="after")await assertTownDisclosures(chrome,false);
    await views(chrome,"multi","game",await assertMultiClock(chrome),"#town-map",manifest);
    await bankTab(chrome);
    await bankOffice(chrome,"multi",manifest);
    await jobOffice(chrome,"multi",manifest);
    await diningOffice(chrome,"multi",manifest);
    await housingOffice(chrome,"multi",manifest);
    await retailOffice(chrome,"multi",manifest);
    await diceOffice(chrome,"multi",manifest);
    await highLowOffice(chrome,"multi",manifest);
    await donutsOffice(chrome,"multi",manifest);
    await instantLotoOffice(chrome,"multi",manifest);
    await top(chrome);await click(chrome,"#logout");
    await until(chrome,"document.querySelector('#auth')?.hidden===false","multi logout");
    await closeResult(chrome);
    await type(chrome,'#login-form [name="username"]',"u1visual");
    await type(chrome,'#login-form [name="password"]',"u1-test-password");
    await click(chrome,'#login-form button[type="submit"]');
    await until(chrome,"document.querySelector('#game')?.hidden===false&&document.querySelectorAll('#town-map button.map-cell').length===192","multi login restored");
    await closeResult(chrome);
    assert.equal((await state(chrome)).name,"U多人居民");
    await assertTheme(chrome,await assertMultiClock(chrome),"#town-map");
    console.log("U1_VISUAL "+JSON.stringify({variant:VARIANT,solo:true,multi:true,widths:[1440,768,375],phases:Object.keys(THEMES),actualFastForward:true,keyboardFocus:true,townOverview:VARIANT==="after",townDisclosures:VARIANT==="after",residentCards:VARIANT==="after",residentDetails:VARIANT==="after",screenshots:manifest,human:false}));
  }finally{
    if(CAPTURE)writeFileSync(join(CAPTURE,"manifest.json"),JSON.stringify({variant:VARIANT,screenshots:manifest,human:false},null,2));
    if(chrome)await chrome.stop();
    if(web)await web.stop();
    rmSync(root,{recursive:true,force:true});
  }
});

 
// U5b.3: real newly registered actors, independent browser sessions and
// actual native confirmation. No balance seeding or mocked POST/receipt.
// This is automation evidence, not a human/long-run acceptance claim.
test("U5b.3 真 Chrome：多人銀行轉帳、拒絕、貸款清償及定期不足額",{
  timeout:180000
},async()=>{
  const root=mkdtempSync(join(tmpdir(),"town-u5b3-bank-"));
  let web=null,sender=null,receiver=null;
  const read=cdp=>evaluate(cdp,`(async()=>{
    const r=await fetch('/api/state');if(!r.ok)throw Error('HTTP '+r.status);
    const s=await r.json();
    return {name:s.character.name,cash:s.character.money,bank:s.character.bank,
      term:s.bankAccount.termBalance,loan:s.bankLoan,ledger:s.bankLedger};
  })()`);
  const ensureAdvanced=async cdp=>{
    if(!await evaluate(cdp,"document.querySelector('#bank-panel .bank-advanced').open"))
      await click(cdp,"#bank-panel .bank-advanced>summary");
    assert.equal(await evaluate(cdp,"document.querySelector('#bank-panel .bank-advanced').open"),true);
  };
  const checkShown=async(cdp,s)=>{
    await ensureAdvanced(cdp);
    const x=await evaluate(cdp,`(()=>({cash:document.querySelector('#bank-available-cash').textContent,
      bank:document.querySelector('#bank-available-balance').textContent,
      term:document.querySelector('#term-balance').textContent,
      rows:[...document.querySelectorAll('#bank-ledger-list li')].map(x=>x.textContent),
      visible:[...document.querySelectorAll('#bank-ledger-list li')].every(x=>x.checkVisibility()),
      width:innerWidth}))()`);
    assert.equal(x.width,375);assert.equal(x.visible,true);
    const fmt=n=>new Intl.NumberFormat("zh-TW").format(n)+" 元";
    assert.equal(x.cash,fmt(s.cash));assert.equal(x.bank,fmt(s.bank));
    assert.equal(x.term,"目前定期存款："+fmt(s.term));assert.equal(x.rows.length,s.ledger.length);
    return x.rows;
  };
  const confirmClick=async(cdp,selector,text)=>{
    const native=cdp.expectConfirm(text);
    await Promise.all([native,click(cdp,selector)]);
  };
  const receipt=async(cdp,text)=>{
    await until(cdp,"document.querySelector('#result-dialog')?.open&&document.querySelector('#result-dialog-message')?.textContent.includes("+JSON.stringify(text)+")",text);
    await closeResult(cdp);
  };
  const rejected=async(cdp,text)=>{
    await until(cdp,"[...document.querySelectorAll('#bank-panel .operation-feedback.error,#result-dialog.error[open] #result-dialog-message')].some(x=>x.textContent.includes("+JSON.stringify(text)+"))",text);
    await closeResult(cdp);
  };
  const register=async(cdp,user,name)=>{
    await cdp.send("Page.enable");await cdp.send("Runtime.enable");
    await cdp.trackBank();
    await viewport(cdp,1440,900);await navigate(cdp,web.url);
    await until(cdp,"document.querySelector('#auth')?.hidden===false&&document.querySelectorAll('#preview-map .preview-cell').length===192","actual multiplayer preview");
    await viewport(cdp,375,812);
    if(await evaluate(cdp,"document.querySelector('#auth').dataset.authTabs==='true'"))
      await click(cdp,"#landing-register-link");
    await type(cdp,'#register-form [name="username"]',user);
    await type(cdp,'#register-form [name="password"]',"u5b3-test-password");
    await click(cdp,'#register-form button[type="submit"]');
    await until(cdp,CREATE_FORM_READY_EXPRESSION,"real registered actor");
    await closeResult(cdp);await createResident(cdp,name);
    await bankTab(cdp);
    await ensureAdvanced(cdp);
  };
  const entry=(s,action,debit,credit,balance)=>{
    const rows=s.ledger.filter(x=>x.action===action);
    assert.equal(rows.length,1,action);
    assert.deepEqual({type:rows[0].type,debit:rows[0].debit,credit:rows[0].credit,balance:rows[0].balance},
      {type:"ordinary",debit,credit,balance});
  };
  const checkTraffic=async(cdp,path,status,count)=>{
    await until(cdp,"true","browser event queue");
    const matches=cdp.bankTraffic().filter(x=>x.path===path);
    assert.equal(matches.length,count,path);assert.equal(matches.at(-1).status,status,path);
    return matches.at(-1).body;
  };
  try{
    web=await startWeb(join(root,"multi"),"multi");
    sender=await openChrome(join(root,"sender"));
    receiver=await openChrome(join(root,"receiver"));
    await register(sender,"u5b3sender","U匯款居民");
    await register(receiver,"u5b3receiver","U收款居民");
    const a0=await read(sender),b0=await read(receiver);
    assert.equal(a0.name,"U匯款居民");assert.equal(b0.name,"U收款居民");
    assert.ok(a0.cash>=10000&&a0.cash<1000000);
    assert.equal(a0.term,0);assert.equal(b0.term,0);
    await type(sender,'#bank-form [name="amount"]',"10000");
    await click(sender,'#bank-form button[value="deposit"]');
    await receipt(sender,"存款完成");
    const funded=await read(sender);
    assert.equal(funded.cash,a0.cash-10000);assert.equal(funded.bank,a0.bank+10000);
    entry(funded,"存入",0,10000,funded.bank);
    const rec='#bank-transfer-form [name="recipientName"]',amt='#bank-transfer-form [name="amount"]';
    const transfer='#bank-transfer-form button[type="submit"]';
    await type(sender,rec,b0.name);await type(sender,amt,"111");
    await confirmClick(sender,transfer,"給「"+b0.name+"」");
    await receipt(sender,"成功轉帳");
    const sent=await read(sender),received=await read(receiver);
    assert.equal(sent.cash,funded.cash);assert.equal(sent.bank,funded.bank-111);
    assert.equal(received.cash,b0.cash);assert.equal(received.bank,b0.bank+111);
    entry(sent,"轉帳給："+b0.name,111,0,sent.bank);
    entry(received,"收到轉帳："+a0.name,0,111,received.bank);
    const tx=await checkTraffic(sender,"/api/bank/transfer",200,1);
    assert.equal(tx.recipientName,b0.name);assert.equal(tx.amount,111);assert.ok(tx.requestId);
    assert.ok((await checkShown(sender,sent)).some(x=>x.includes("轉帳給："+b0.name)&&x.includes("支出 111 元")));
    await navigate(receiver,web.url);
    await until(receiver,"document.querySelector('#game')?.hidden===false&&document.querySelectorAll('#town-map button.map-cell').length===192","receiver real reload");
    await bankTab(receiver);
    assert.deepEqual(await read(receiver),received);
    assert.ok((await checkShown(receiver,received)).some(x=>x.includes("收到轉帳："+a0.name)&&x.includes("入帳 111 元")));
    await ensureAdvanced(sender);
    await type(sender,rec,a0.name);await type(sender,amt,"1");
    await confirmClick(sender,transfer,"給「"+a0.name+"」");
    await rejected(sender,"不能轉帳給自己的角色");
    await checkTraffic(sender,"/api/bank/transfer",400,2);
    assert.deepEqual(await read(sender),sent);assert.deepEqual(await read(receiver),received);
    // Insufficient term funds are a real product refusal, not a fabricated success.
    await type(sender,'#term-deposit-form [name="units"]',"1");
    // Observe the original single gesture without changing focus, layout, feedback or request.
    // A prior rejection is above the term form; native change may clear it while clicking.
    await evaluate(sender,`(()=>{
      const form=document.querySelector('#term-deposit-form'),button=form.querySelector('button[type=submit]');
      const entries=[];
      const snapshot=event=>{
        const r=button.getBoundingClientRect(),target=event?.target;
        const x=event?.clientX,y=event?.clientY;
        const hit=Number.isFinite(x)&&Number.isFinite(y)?document.elementFromPoint(x,y):null;
        const label=e=>e?.tagName?{tag:e.tagName,id:e.id||'',name:e.name||'',form:e.form?.id||e.closest?.('form')?.id||''}:null;
        return {type:event?.type||'snapshot',trusted:event?.isTrusted??null,target:label(target),
          hit:label(hit),x:x??null,y:y??null,scrollY,button:{top:r.top,bottom:r.bottom,left:r.left,right:r.right,disabled:button.disabled},
          active:label(document.activeElement),feedback:[...document.querySelectorAll('.operation-feedback')].map(e=>({text:e.textContent,top:e.getBoundingClientRect().top})),
          units:form.elements.units.value};
      };
      const events=['pointerdown','pointerup','click','submit','change','focus','blur','invalid'];
      const observe=event=>entries.push(snapshot(event));
      for(const type of events)document.addEventListener(type,observe,true);
      window.__u5bTermTrace={entries,finish(){for(const type of events)document.removeEventListener(type,observe,true);return {entries,final:snapshot()}}};
      entries.push(snapshot());return true;
    })()`);
    let gesture;
    try{
      await click(sender,'#term-deposit-form button[type="submit"]');
    }finally{
      gesture=await evaluate(sender,"window.__u5bTermTrace.finish()");
      console.log("U5B3_TERM_TRACE "+JSON.stringify({gesture,traffic:sender.bankTraffic(),human:false}));
    }
    const down=gesture.entries.find(e=>e.type==="pointerdown");
    const up=gesture.entries.find(e=>e.type==="pointerup");
    const change=gesture.entries.find(e=>e.type==="change");
    const clicked=gesture.entries.find(e=>e.type==="click");
    const submits=gesture.entries.filter(e=>e.type==="submit");
    assert.ok(down?.trusted&&up?.trusted&&change?.trusted&&clicked?.trusted);
    assert.equal(down.hit?.form,"term-deposit-form");
    assert.ok(down.feedback.some(e=>e.text.includes("不能轉帳給自己的角色")));
    if(VARIANT==="before"&&up.hit?.id==="term-cancel"){
      // A real historical baseline may reproduce the known defect. Verify
      // it explicitly, never treating a missed gesture as a successful POST.
      // Only this comparative baseline makes a separate, deliberate second
      // gesture after recording the first miss; candidate/push never retry.
      assert.equal(change.feedback.length,0);
      assert.ok(down.button.top-up.button.top>=44);
      assert.equal(submits.length,0);
      assert.equal(sender.bankTraffic().filter(x=>x.path==="/api/bank/term").length,0);
      assert.deepEqual(await read(sender),sent);
      console.log("U5B3_BASELINE_KNOWN_MISS "+JSON.stringify({shift:down.button.top-up.button.top,firstPost:0,human:false}));
      await click(sender,'#term-deposit-form button[type="submit"]');
    }else{
      assert.equal(up.hit?.form,"term-deposit-form");
      assert.equal(clicked.target?.form,"term-deposit-form");
      assert.ok(Math.abs(down.button.top-up.button.top)<=1,"button moves during original pointer gesture");
      assert.ok(change.feedback.some(e=>e.text.includes("不能轉帳給自己的角色")));
      assert.equal(submits.length,1);
      assert.equal(submits[0].trusted,true);
      assert.equal(submits[0].target?.id,"term-deposit-form");
    }
    await rejected(sender,"現金餘額不足以存入定期存款");
    await checkTraffic(sender,"/api/bank/term",400,1);
    assert.deepEqual(await read(sender),sent);
    assert.equal(await evaluate(sender,"document.querySelector('#term-cancel').disabled"),true);
    const quote=sent.loan,plan=quote.plans.find(x=>x.payments===12);
    assert.ok(!quote.active&&quote.maxPrincipal>0&&plan&&sent.bank+quote.maxPrincipal>=plan.totalRepayment);
    assert.equal(await evaluate(sender,"document.querySelector('#loan-plan').value"),"12");
    await confirmClick(sender,"#loan-borrow","確定借入");
    await receipt(sender,"貸款已撥入普通帳戶");
    const borrowed=await read(sender);
    assert.equal(borrowed.cash,sent.cash);assert.equal(borrowed.bank,sent.bank+quote.maxPrincipal);
    assert.equal(borrowed.loan.active,true);assert.equal(borrowed.loan.originalPrincipal,quote.maxPrincipal);
    assert.equal(borrowed.loan.remainingPayments,plan.payments);
    assert.equal(borrowed.loan.totalOutstanding,plan.totalRepayment);
    entry(borrowed,"住宅貸款撥款",0,quote.maxPrincipal,borrowed.bank);
    assert.equal((await checkTraffic(sender,"/api/bank/loan/borrow",200,1)).payments,12);
    assert.equal(await evaluate(sender,"document.querySelector('#loan-borrow-form').hidden"),true);
    assert.equal(await evaluate(sender,"document.querySelector('#loan-payoff').hidden"),false);
    await confirmClick(sender,"#loan-payoff","確定從普通存款一次支付");
    await receipt(sender,"剩餘貸款已全額清償");
    const paid=await read(sender);
    assert.equal(paid.cash,sent.cash);assert.equal(paid.bank,borrowed.bank-plan.totalRepayment);
    assert.equal(paid.loan.active,false);assert.equal(paid.loan.totalOutstanding,0);
    entry(paid,"住宅貸款一次清償",plan.totalRepayment,0,paid.bank);
    await checkTraffic(sender,"/api/bank/loan/payoff",200,1);
    assert.equal(await evaluate(sender,"document.querySelector('#loan-payoff').hidden"),true);
    assert.ok((await checkShown(sender,paid)).some(x=>x.includes("住宅貸款一次清償")));
    await navigate(sender,web.url);
    await until(sender,"document.querySelector('#game')?.hidden===false&&document.querySelectorAll('#town-map button.map-cell').length===192","sender real reload");
    await bankTab(sender);assert.deepEqual(await read(sender),paid);
    assert.ok((await checkShown(sender,paid)).some(x=>x.includes("住宅貸款一次清償")));
    assert.deepEqual(await read(receiver),received);
    console.log("U5B3_BANK "+JSON.stringify({width:375,realActors:2,transfer:{amount:111,sender:sent.bank,receiver:received.bank},loan:{principal:quote.maxPrincipal,repayment:plan.totalRepayment,balance:paid.bank},selfTransferRejected:true,termInsufficientRejected:true,reload:true,traffic:sender.bankTraffic(),human:false}));
  }finally{
    if(receiver)await receiver.stop();
    if(sender)await sender.stop();
    if(web)await web.stop();
    rmSync(root,{recursive:true,force:true});
  }
});

// U5b.4: controlled funds only, separate from U5b.3's unseeded two-player flow.
// Create the resident through the real UI; only after stopping the isolated
// server seed the starting cash. Deposit and cancellation use the real UI/API.
test("U5b.4 受控資金真 Chrome：超級定期成功存入、全額解約及重啟",{
  timeout:180000
},async()=>{
  const root=mkdtempSync(join(tmpdir(),"town-u5b4-term-")),dir=join(root,"solo");
  let web=null,chrome=null;
  const fixtureCash=2500000,principal=2000000;
  const read=()=>evaluate(chrome,`(async()=>{
    const r=await fetch('/api/state');if(!r.ok)throw Error('HTTP '+r.status);
    const s=await r.json();
    return {name:s.character.name,cash:s.character.money,bank:s.character.bank,
      term:s.bankAccount.termBalance,day:s.bankAccount.lastInterestDay,ledger:s.bankLedger};
  })()`);
  const fmt=n=>new Intl.NumberFormat("zh-TW").format(n)+" 元";
  const open=async profile=>{
    chrome=await openChrome(join(root,profile));
    await chrome.send("Page.enable");await chrome.send("Runtime.enable");
    await chrome.trackBank();
    await viewport(chrome,1440,900);await navigate(chrome,web.url);
  };
  const close=async()=>{
    if(chrome){await chrome.stop();chrome=null;}
    if(web){await web.stop();web=null;}
  };
  const ready=async()=>{
    await until(chrome,"document.querySelector('#game')?.hidden===false&&document.querySelectorAll('#town-map button.map-cell').length===192","controlled resident real reload");
    await viewport(chrome,375,812);await bankTab(chrome);
    if(!await evaluate(chrome,"document.querySelector('#bank-panel .bank-advanced').open"))
      await click(chrome,"#bank-panel .bank-advanced>summary");
    assert.equal(await evaluate(chrome,"document.querySelector('#bank-panel .bank-advanced').open"),true);
  };
  const receipt=async text=>{
    await until(chrome,"document.querySelector('#result-dialog')?.open&&document.querySelector('#result-dialog-message')?.textContent.includes("+JSON.stringify(text)+")",text);
    await closeResult(chrome);
  };
  const shown=async s=>{
    const a=await evaluate(chrome,`(()=>({width:innerWidth,
      cash:document.querySelector('#bank-available-cash').textContent,
      bank:document.querySelector('#bank-available-balance').textContent,
      term:document.querySelector('#term-balance').textContent,
      cancel:document.querySelector('#term-cancel').disabled,
      rows:[...document.querySelectorAll('#bank-ledger-list li')].map(e=>({text:e.textContent,visible:e.checkVisibility()}))
    }))()`);
    assert.equal(a.width,375);assert.equal(a.cash,fmt(s.cash));assert.equal(a.bank,fmt(s.bank));
    assert.equal(a.term,"目前定期存款："+fmt(s.term));assert.equal(a.cancel,s.term===0);
    assert.equal(a.rows.length,s.ledger.length);assert.ok(a.rows.every(e=>e.visible));
    return a.rows.map(e=>e.text);
  };
  const entry=(s,action,debit,credit,balance)=>{
    const rows=s.ledger.filter(e=>e.action===action);
    assert.equal(rows.length,1,action);
    assert.deepEqual({type:rows[0].type,debit:rows[0].debit,credit:rows[0].credit,balance:rows[0].balance},
      {type:"term",debit,credit,balance});
  };
  const traffic=action=>{
    const a=chrome.bankTraffic().filter(e=>e.path==="/api/bank/term");
    assert.equal(a.length,1);assert.equal(a[0].status,200);assert.equal(a[0].body.action,action);
    return a[0];
  };
  try{
    web=await startWeb(dir,"solo");
    // Keep the controlled single-day case away from midnight; no interest or
    // tax assertions are removed from other tests.
    const midnight=Math.floor((Date.now()+8*3600000)/86400000)*86400000-8*3600000+86400000;
    seedClock(dir,midnight+(10*60+15)*60000);
    await open("create");
    await createResident(chrome,"U定期受控居民");
    await close();
    const db=new DatabaseSync(join(dir,"solo.sqlite"));
    try{
      const rows=db.prepare("SELECT user_id,name,money FROM characters").all();
      assert.equal(rows.length,1);assert.equal(rows[0].name,"U定期受控居民");
      assert.equal(db.prepare("UPDATE characters SET money=? WHERE user_id=? AND name=?")
        .run(fixtureCash,rows[0].user_id,rows[0].name).changes,1);
    }finally{db.close();}
    web=await startWeb(dir,"solo");await open("deposit");await ready();
    const initial=await read();
    assert.equal(initial.name,"U定期受控居民");assert.equal(initial.cash,fixtureCash);assert.equal(initial.term,0);
    await shown(initial);
    await type(chrome,'#term-deposit-form [name="units"]',"2");
    await click(chrome,'#term-deposit-form button[type="submit"]');
    await receipt("已存入超級定期");
    const deposited=await read();
    assert.equal(deposited.day,initial.day);assert.equal(deposited.cash,initial.cash-principal);
    assert.equal(deposited.bank,initial.bank);assert.equal(deposited.term,principal);
    entry(deposited,"超級定期存入",0,principal,principal);
    assert.equal(traffic("deposit").body.units,2);
    assert.ok((await shown(deposited)).some(x=>x.includes("超級定期存入")&&x.includes(fmt(principal))));
    const depositTraffic=chrome.bankTraffic();
    // Real server/process and browser restart, not a synthetic state replacement.
    await close();web=await startWeb(dir,"solo");await open("cancel");await ready();
    assert.deepEqual(await read(),deposited);await shown(deposited);
    const native=chrome.expectConfirm("確定解約全部超級定期存款嗎？");
    const [prompt]=await Promise.all([native,click(chrome,"#term-cancel")]);
    assert.ok(prompt.includes(fmt(principal))&&prompt.includes("不能部分提款"));
    await receipt("超級定期已解約");
    const cancelled=await read();
    assert.equal(cancelled.day,initial.day);assert.equal(cancelled.cash,fixtureCash);
    assert.equal(cancelled.bank,initial.bank);assert.equal(cancelled.term,0);
    entry(cancelled,"超級定期存入",0,principal,principal);
    entry(cancelled,"超級定期解約",principal,0,0);
    assert.deepEqual(traffic("cancel").body,{action:"cancel"});
    assert.ok((await shown(cancelled)).some(x=>x.includes("超級定期解約")&&x.includes(fmt(principal))));
    const cancelTraffic=chrome.bankTraffic();
    await navigate(chrome,web.url);await ready();
    assert.deepEqual(await read(),cancelled);await shown(cancelled);
    console.log("U5B4_TERM_CONTROLLED "+JSON.stringify({mode:"solo",width:375,controlledFunds:true,controlledClock:true,
      fixtureCash,principal,depositCash:deposited.cash,cancelCash:cancelled.cash,ordinaryUnchanged:true,
      processRestart:true,reload:true,depositTraffic,cancelTraffic,human:false}));
  }finally{
    await close();rmSync(root,{recursive:true,force:true});
  }
});

// U5d room: a real Web starter map, real UI build and owner board.
// Seed cash only while the isolated server is stopped; never claim natural income.
test("U5d 受控資金真 Chrome：住宅建地、建造、室內配置與留言",{
  timeout:180000
},async()=>{
  const root=mkdtempSync(join(tmpdir(),"town-u5d-room-")),dir=join(root,"solo");
  let web=null,chrome=null;
  const manifest=CAPTURE&&readFileSync(join(CAPTURE,"manifest.json"),"utf8");
  const shots=manifest?JSON.parse(manifest).screenshots:[];
  const open=async name=>{
    chrome=await openChrome(join(root,name));
    await chrome.send("Page.enable");await chrome.send("Runtime.enable");
    await viewport(chrome,1440,900);await navigate(chrome,web.url);
  };
  const close=async()=>{
    if(chrome){await chrome.stop();chrome=null;}
    if(web){await web.stop();web=null;}
  };
  const read=()=>evaluate(chrome,`(async()=>{
    const r=await fetch('/api/state');if(!r.ok)throw Error('HTTP '+r.status);
    const s=await r.json(),c=s.houseCatalog;
    return {name:s.character.name,cash:s.character.money,bank:s.character.bank,
      houses:s.houses,events:s.houseEvents,catalog:c,map:s.map};
  })()`);
  const chosen=()=>evaluate(chrome,`(async()=>{
    const s=await(await fetch('/api/state')).json(),c=s.houseCatalog;
    const design=c.designs.find(x=>x.id===document.querySelector('#house-design').value);
    const interior=c.interiorOptions.find(x=>String(x.rank)===document.querySelector('#house-interior').value);
    return {design,interior,total:(c.landWan+design.priceWan+interior.priceWan)*10000};
  })()`);
  const ready=()=>until(chrome,"document.querySelector('#game')?.hidden===false&&document.querySelectorAll('#town-map button.map-cell').length===192","real resident/map");
  const visit=()=>evaluate(chrome,`(async()=>{
    const s=await(await fetch('/api/state')).json(),id=s.houses[0].id;
    const r=await fetch('/api/house/visit?houseId='+encodeURIComponent(id));
    if(!r.ok)throw Error('HTTP '+r.status);return r.json();
  })()`);
  const enter=async()=>{
    await click(chrome,"#facility-tab-house");
    await click(chrome,"#owned-houses .owned-house>button.secondary:not(.house-sell)");
    await until(chrome,"!document.querySelector('#room-panel').hidden&&!document.querySelector('#room-settings').hidden&&document.querySelectorAll('#room-slot-inputs .room-slot-editor').length>0","actual owner room");
  };
  const inspect=async(width,stage)=>{
    const v=await visit();
    const x=await evaluate(chrome,`(()=>{const p=document.querySelector('#room-panel'),b=p.getBoundingClientRect();
      const controls=[...p.querySelectorAll('button,input,select,textarea')].filter(x=>x.checkVisibility());
      return {title:document.querySelector('#room-title').textContent,owner:document.querySelector('#room-owner').textContent,
        slots:document.querySelectorAll('#room-slot-inputs .room-slot-editor').length,
        nav:[...document.querySelectorAll('#room-nav button')].map(x=>x.textContent),
        radius:getComputedStyle(document.querySelector('#room-body')).borderRadius,
        controls:controls.map(e=>{const r=e.getBoundingClientRect();return {height:r.height,inside:r.left>=b.left-1&&r.right<=b.right+1}})};
    })()`);
    assert.equal(x.title,v.houseName);assert.ok(x.owner.includes(v.ownerName));assert.equal(x.slots,v.capacity);
    assert.deepEqual(x.nav,[...v.available.map(s=>s.title),"更新室內內容"]);
    if(VARIANT==="after"){
      assert.equal(x.radius,"7px");assert.ok(x.controls.length>2&&x.controls.every(e=>e.height>=44&&e.inside),JSON.stringify(x.controls));
    }
    await evaluate(chrome,"document.querySelector('#room-"+(stage==="config"?"settings":"body")+"').scrollIntoView({behavior:'instant',block:'center'});true");
    await capture(chrome,"solo-room-"+stage+"-"+width,shots);
  };
  try{
    web=await startWeb(dir,"solo");await open("create");await createResident(chrome,"U室內受控居民");
    const native=chrome.expectConfirm("這不是遺失的原版地圖");
    await Promise.all([native,click(chrome,"#solo-starter-create")]);
    await until(chrome,"document.querySelector('#solo-starter-town').hidden&&!document.querySelector('#solo-play-guide').hidden","player selected Web starter map");
    await closeResult(chrome);
    const initial=await read();
    assert.equal(initial.map.source,"web-solo-starter");assert.equal(initial.houses.length,0);
    assert.equal(initial.map.cells[48].raw,"空地");
    await click(chrome,"#facility-tab-house");
    const quote=await chosen();assert.ok(quote.design.supported&&Number.isSafeInteger(quote.total)&&quote.total>0);
    const cash=quote.total+100000;
    await close();
    const db=new DatabaseSync(join(dir,"solo.sqlite"));
    try{
      const rows=db.prepare("SELECT user_id,name FROM characters").all();
      assert.equal(rows.length,1);assert.equal(rows[0].name,initial.name);
      assert.equal(db.prepare("UPDATE characters SET money=? WHERE user_id=? AND name=?").run(cash,rows[0].user_id,initial.name).changes,1);
    }finally{db.close();}
    web=await startWeb(dir,"solo");await open("build");await ready();
    const funded=await read();assert.equal(funded.cash,cash);assert.equal(funded.houses.length,0);
    await viewport(chrome,375,812);await click(chrome,"#town-map button.map-cell:nth-of-type(49)");
    await until(chrome,"!document.querySelector('#facility-pane-house').hidden&&document.querySelector('#house-target').textContent.includes('D1')&&!document.querySelector('#house-submit').disabled","actual chosen D1 lot");
    assert.deepEqual(await chosen(),quote);
    await click(chrome,"#house-submit");
    await until(chrome,"document.querySelectorAll('#owned-houses .owned-house').length===1","real house construction");
    await closeResult(chrome);
    const built=await read();
    assert.equal(built.cash,100000);assert.equal(built.bank,funded.bank);assert.equal(built.houses.length,1);
    assert.equal(built.houses[0].location,"D1");assert.equal(built.houses[0].purchasePrice,quote.total);
    assert.equal(built.houses[0].image,quote.design.image);
    assert.ok(built.events.some(e=>e.amount===quote.total&&e.location==="D1"));
    await enter();
    const empty=await visit();assert.equal(empty.owner,true);assert.equal(empty.capacity,4-quote.interior.rank);
    assert.equal(empty.available.length,0);
    for(const [w,h] of SIZES){await viewport(chrome,w,h);await inspect(w,"config");}
    const select="#room-slot-inputs .room-slot-editor:first-child .room-slot-type";
    await evaluate(chrome,"document.querySelector("+JSON.stringify(select)+").focus({preventScroll:true});true");
    assert.ok(await evaluate(chrome,"document.activeElement===document.querySelector("+JSON.stringify(select)+")"));
    for(const [key,code] of [["Home",36],["ArrowDown",40]])for(const type of ["keyDown","keyUp"])
      await chrome.send("Input.dispatchKeyEvent",{type,key,code:key,windowsVirtualKeyCode:code});
    assert.equal(await evaluate(chrome,"document.querySelector("+JSON.stringify(select)+").value"),"0");
    await type(chrome,"#room-slot-inputs .room-slot-editor:first-child .room-slot-title","U住宅留言區");
    await click(chrome,"#room-config-form button[type=submit]");
    await until(chrome,"document.querySelector('#room-nav').textContent.includes('U住宅留言區')&&Boolean(document.querySelector('.room-post-form textarea'))","real room configuration saved");
    await closeResult(chrome);
    const configured=await visit();
    assert.equal(configured.available.length,1);assert.equal(configured.selected.type,"0");assert.equal(configured.selected.title,"U住宅留言區");
    assert.equal(configured.canPost,true);
    await type(chrome,"#room-body .room-post-form textarea","U真住宅留言");
    await click(chrome,"#room-body .room-post-form button[type=submit]");
    await until(chrome,"document.querySelector('#room-body .room-post-text')?.textContent==='U真住宅留言'","real room post");
    await closeResult(chrome);
    const posted=await visit();assert.equal(posted.posts.length,1);assert.equal(posted.posts[0].body,"U真住宅留言");assert.equal(posted.posts[0].canDelete,true);
    for(const [w,h] of SIZES){await viewport(chrome,w,h);await inspect(w,"board");}
    await navigate(chrome,web.url);await ready();await enter();
    assert.deepEqual(await visit(),posted);assert.equal((await read()).houses[0].id,built.houses[0].id);
    await click(chrome,"#room-close");assert.equal(await evaluate(chrome,"document.querySelector('#room-panel').hidden"),true);
    console.log("U5D_ROOM_CONTROLLED "+JSON.stringify({source:"web-solo-starter",lot:"D1",controlledFunds:true,cash,price:quote.total,capacity:posted.capacity,houseId:built.houses[0].id,board:true,post:true,reload:true,widths:[1440,768,375],human:false}));
  }finally{
    if(CAPTURE)writeFileSync(join(CAPTURE,"manifest.json"),JSON.stringify({variant:VARIANT,screenshots:shots,human:false},null,2));
    await close();rmSync(root,{recursive:true,force:true});
  }
});

// U5f: real hospital preventive treatment and original bath entry/exit.
// Cash is controlled in the isolated DB only while the server is stopped.
test("U5f 受控資金真 Chrome：醫院預防治療、原版溫泉入浴與離開",{
  timeout:180000
},async()=>{
  const root=mkdtempSync(join(tmpdir(),"town-u5f-health-")),dir=join(root,"solo");
  let web=null,chrome=null;
  const shots=CAPTURE?JSON.parse(readFileSync(join(CAPTURE,"manifest.json"),"utf8")).screenshots:[];
  const stop=async()=>{
    if(chrome){await chrome.stop();chrome=null;}
    if(web){await web.stop();web=null;}
  };
  const open=async name=>{
    chrome=await openChrome(join(root,name));await chrome.send("Page.enable");await chrome.send("Runtime.enable");
    await viewport(chrome,1440,900);await navigate(chrome,web.url);
  };
  const read=()=>evaluate(chrome,`(async()=>{
    const r=await fetch('/api/state');if(!r.ok)throw Error('HTTP '+r.status);
    const s=await r.json();return {name:s.character.name,cash:s.character.money,bank:s.character.bank,
      health:s.health,hospital:s.hospital,onsen:s.onsen,ms:s.gameTimeMs};
  })()`);
  const ready=()=>until(chrome,"document.querySelector('#game')?.hidden===false&&document.querySelectorAll('#town-map button.map-cell').length===192","resident/map");
  const money=n=>new Intl.NumberFormat("zh-TW").format(n)+" 元";
  const check=async(panel,width,stage)=>{
    const x=await evaluate(chrome,`(()=>{const p=document.querySelector(${JSON.stringify(panel)}),b=p.getBoundingClientRect();
      const controls=[...p.querySelectorAll('button,summary')].filter(e=>e.checkVisibility());
      return {hidden:p.hidden,controls:controls.map(e=>{const r=e.getBoundingClientRect();return {height:r.height,inside:r.left>=b.left-1&&r.right<=b.right+1}})};
    })()`);
    assert.equal(x.hidden,false);assert.ok(x.controls.length>0);
    if(VARIANT==="after")assert.ok(x.controls.every(c=>c.height>=44&&c.inside),JSON.stringify(x.controls));
    await evaluate(chrome,"document.querySelector("+JSON.stringify(panel)+").scrollIntoView({behavior:'instant',block:'start'});true");
    await pause(250);await capture(chrome,"solo-health-"+stage+"-"+width,shots);
  };
  try{
    web=await startWeb(dir,"solo");await open("create");await createResident(chrome,"U醫浴居民");
    const native=chrome.expectConfirm("這不是遺失的原版地圖");
    await Promise.all([native,click(chrome,"#solo-starter-create")]);
    await until(chrome,"document.querySelector('#solo-starter-town').hidden&&!document.querySelector('#solo-play-guide').hidden","Web starter map");
    await closeResult(chrome);
    const initial=await read();assert.equal(initial.hospital.disease.key,"healthy");
    assert.ok(initial.onsen.available&&initial.onsen.options.length===8);
    const affordable=initial.onsen.options.reduce((a,b)=>a.fee<=b.fee?a:b);
    const cash=initial.hospital.price+affordable.fee+100000;
    await stop();
    const db=new DatabaseSync(join(dir,"solo.sqlite"));
    try{
      const rows=db.prepare("SELECT user_id,name FROM characters").all();
      assert.equal(rows.length,1);assert.equal(rows[0].name,initial.name);
      assert.equal(db.prepare("UPDATE characters SET money=? WHERE user_id=? AND name=?").run(cash,rows[0].user_id,initial.name).changes,1);
    }finally{db.close();}
    web=await startWeb(dir,"solo");await open("action");await ready();
    const funded=await read();assert.equal(funded.cash,cash);
    assert.equal(funded.hospital.disease.key,"healthy");
    await click(chrome,"#facility-tab-hospital");
    await until(chrome,"!document.querySelector('#facility-pane-hospital').hidden&&!document.querySelector('#hospital-treat').disabled","hospital quote");
    for(const [w,h] of SIZES){
      await viewport(chrome,w,h);
      const dom=await evaluate(chrome,"({diagnosis:document.querySelector('#hospital-diagnosis').textContent,cost:document.querySelector('#hospital-cost').textContent})");
      assert.ok(dom.diagnosis.includes(funded.health.name));assert.ok(dom.cost.includes(money(funded.hospital.price)));
      await check("#hospital-panel",w,"hospital");
    }
    const confirm=chrome.expectConfirm("確定支付 "+money(funded.hospital.price)+" 接受醫院治療嗎？");
    await Promise.all([confirm,click(chrome,"#hospital-treat")]);
    await until(chrome,`(async()=>{const s=await(await fetch('/api/state')).json();return s.character.money===${cash-funded.hospital.price}&&s.health.index===50})()`,"actual treatment");
    await until(chrome,"document.querySelector('#result-dialog')?.open===true&&document.querySelector('#result-dialog-message')?.textContent.includes('已完成醫院治療')","actual treatment receipt");
    await closeResult(chrome);
    await until(chrome,"document.querySelector('#result-dialog')?.open===false","treatment receipt closed");
    const treated=await read();assert.equal(treated.cash,cash-funded.hospital.price);assert.equal(treated.health.index,50);assert.equal(treated.bank,funded.bank);
    await click(chrome,"#facility-tab-onsen");
    await until(chrome,"!document.querySelector('#facility-pane-onsen').hidden&&document.querySelectorAll('#onsen-options .onsen-option').length===8","real bath list");
    const bath=treated.onsen.options.find(x=>x.key===affordable.key);
    assert.ok(bath&&!bath.reason);
    for(const [w,h] of SIZES){
      await viewport(chrome,w,h);
      const rows=await evaluate(chrome,`[...document.querySelectorAll('#onsen-options .onsen-option')].map(r=>({title:r.querySelector('strong').textContent,key:r.querySelector('button').dataset.bathKey,disabled:r.querySelector('button').disabled,text:r.querySelector('button').textContent}))`);
      assert.deepEqual(rows,treated.onsen.options.map(x=>({title:x.label+"｜"+money(x.fee),key:x.key,disabled:Boolean(x.reason),text:x.reason||"入浴"})));
      await check("#onsen-panel",w,"bath-list");
    }
    await click(chrome,"#onsen-options button[data-bath-key="+JSON.stringify(bath.key)+"]");
    await until(chrome,"!document.querySelector('#onsen-active-screen').hidden&&document.querySelector('#game').hidden&&document.querySelector('#onsen-background').complete&&document.querySelector('#onsen-background').naturalWidth>0","actual bath active");
    const entered=await read();assert.equal(entered.cash,treated.cash-bath.fee);assert.equal(entered.bank,treated.bank);
    assert.ok(entered.onsen.active);assert.equal(entered.onsen.active.entry.fee,bath.fee);
    assert.equal(entered.onsen.active.entry.rate,bath.rate);
    for(const [w,h] of SIZES){
      await viewport(chrome,w,h);
      const active=await evaluate(chrome,"({title:document.querySelector('#onsen-active-title').textContent,receipt:document.querySelector('#onsen-active-receipt').textContent,background:document.querySelector('#onsen-background').getAttribute('src'),body:document.querySelector('#onsen-body-countdown').textContent,brain:document.querySelector('#onsen-brain-countdown').textContent,advance:!document.querySelector('#onsen-time-advance').hidden})");
      assert.ok(active.title.includes(bath.label)&&active.receipt.includes(money(bath.fee))&&active.body&&active.brain&&active.advance);
      assert.equal(active.background,"/legacy-assets/onsen/"+entered.onsen.active.entry.backgroundIndex+".jpg");
      await check("#onsen-active-screen",w,"active");
    }
    await navigate(chrome,web.url);
    await until(chrome,"document.querySelector('#onsen-active-screen')?.hidden===false&&document.querySelector('#game')?.hidden===true","bath retained on reload");
    assert.equal((await read()).onsen.active.id,entered.onsen.active.id);
    await click(chrome,"#onsen-leave");
    await ready();await closeResult(chrome);
    const left=await read();assert.equal(left.onsen.active,null);assert.equal(left.cash,entered.cash);assert.equal(left.bank,funded.bank);
    console.log("U5F_HEALTH_ONSEN_CONTROLLED "+JSON.stringify({controlledFunds:true,cash,hospital:funded.hospital.price,health:left.health.index,bath:bath.key,fee:bath.fee,bathId:entered.onsen.active.id,reload:true,leave:true,widths:[1440,768,375],human:false}));
  }finally{
    if(CAPTURE)writeFileSync(join(CAPTURE,"manifest.json"),JSON.stringify({variant:VARIANT,screenshots:shots,human:false},null,2));
    await stop();rmSync(root,{recursive:true,force:true});
  }
});

// U5g first slice: actual dice UI, native confirmation and real server RNG.
// Same harness in before/after: the solo starter is created by retailOffice,
// never treated as an original historical map; multi remains unconfigured.
async function diceOffice(cdp,mode,manifest){
  await click(cdp,"#facility-tab-games");
  await until(cdp,"document.querySelector('#facility-pane-games')?.hidden===false&&document.querySelector('#arcade-dice-stake')?.options.length===5","dice facility ready");
  const read=()=>evaluate(cdp,`(async()=>{
    const r=await fetch('/api/state');if(!r.ok)throw Error('HTTP '+r.status);
    const s=await r.json(),d=s.arcadeDice,p=document.querySelector('#arcade-dice-panel');
    const stake=p.querySelector('#arcade-dice-stake'),g=p.querySelector('#arcade-dice-guess');
    const bounds=p.getBoundingClientRect(),button=p.querySelector('#arcade-dice-submit');
    const controls=[...p.querySelectorAll('select,button,summary')].map(e=>{const b=e.getBoundingClientRect();return {height:b.height,inside:b.left>=bounds.left-1&&b.right<=bounds.right+1}});
    return {available:d.available,cash:s.character.money,bank:s.character.bank,rates:d.rates,
      history:d.history,readyAt:d.readyAt,ms:s.gameTimeMs,stake:Number(stake.value),guess:g.value,
      options:[...stake.options].map(x=>Number(x.value)),disabled:button.disabled,
      status:p.querySelector('#arcade-dice-status').textContent,quote:p.querySelector('#arcade-dice-quote').textContent,
      result:p.querySelector('#arcade-dice-result').textContent,rows:p.querySelectorAll('#arcade-dice-history li').length,
      border:getComputedStyle(p.querySelector('#arcade-dice-quote')).borderLeftWidth,controls};
  })()`);
  const initial=await read();
  assert.equal(initial.available,mode==="solo");assert.equal(initial.history.length,0);
  assert.deepEqual(initial.rates,[10000,50000,100000,500000,1000000]);
  assert.equal(initial.stake,10000);assert.equal(initial.guess,"even");
  assert.equal(initial.disabled,mode!=="solo"||initial.cash<initial.stake);
  assert.ok(initial.cash>=initial.stake,"new resident can afford original minimum");
  for(const [width,height] of SIZES){
    await viewport(cdp,width,height);const x=await read();
    assert.deepEqual(x.options,x.rates);assert.equal(x.rows,0);
    assert.match(x.quote,/10,000/);assert.match(x.result,/尚無擲骰紀錄/);
    assert.match(x.status,mode==="solo"?/已開放/:/沒有遊樂中心/);
    assert.equal(x.disabled,mode!=="solo");
    if(VARIANT==="after"){assert.equal(x.border,"3px");assert.ok(x.controls.every(c=>c.height>=44&&c.inside),JSON.stringify(x.controls));}
    await evaluate(cdp,"document.querySelector('#arcade-dice-quote').scrollIntoView({behavior:'instant',block:'center'});true");
    await capture(cdp,mode+"-dice-quote-"+width,manifest);
  }
  await click(cdp,"#arcade-dice-panel .explain>summary");
  assert.equal(await evaluate(cdp,"document.querySelector('#arcade-dice-panel .explain').open"),true);
  await click(cdp,"#arcade-dice-panel .explain>summary");
  if(mode==="solo"){
    const native=cdp.expectConfirm("確認下注");
    await Promise.all([native,click(cdp,"#arcade-dice-submit")]);
    await until(cdp,"document.querySelector('#result-dialog')?.open&&document.querySelector('#result-dialog-message')?.textContent.includes('骰子結果')","real dice receipt");
    await closeResult(cdp);
    const played=await read(),round=played.history[0];
    assert.equal(played.history.length,1);assert.equal(played.rows,1);
    assert.equal(round.stake,10000);assert.equal(round.guess,"even");
    assert.ok([round.dieOne,round.dieTwo].every(n=>Number.isInteger(n)&&n>=1&&n<=6));
    assert.equal(round.total,round.dieOne+round.dieTwo);
    assert.equal(round.won,round.total%2===0);assert.equal(round.delta,round.won?10000:-10000);
    assert.equal(played.cash,initial.cash+round.delta);assert.equal(played.bank,initial.bank);
    assert.equal(played.readyAt,round.playedAt+300000);assert.equal(played.disabled,true);
    assert.match(played.status,/冷卻中/);assert.ok(played.result.includes(String(round.total)));
    for(const [width,height] of SIZES){
      await viewport(cdp,width,height);
      await evaluate(cdp,"document.querySelector('#arcade-dice-result').scrollIntoView({behavior:'instant',block:'center'});true");
      await capture(cdp,mode+"-dice-result-"+width,manifest);
    }
    const url=await evaluate(cdp,"location.href");
    await navigate(cdp,url);
    await until(cdp,"document.querySelector('#game')?.hidden===false&&document.querySelectorAll('#town-map button.map-cell').length===192","dice reload");
    await click(cdp,"#facility-tab-games");
    await until(cdp,"document.querySelector('#arcade-dice-history')?.querySelectorAll('li').length===1","persisted dice row");
    const restored=await read();assert.deepEqual(restored.history,played.history);assert.equal(restored.cash,played.cash);assert.equal(restored.bank,played.bank);assert.equal(restored.disabled,true);
    console.log("U5G_DICE "+JSON.stringify({mode,widths:[1440,768,375],nativeConfirm:true,realRng:true,stake:round.stake,delta:round.delta,cashBefore:initial.cash,cashAfter:played.cash,cooldown:true,reload:true,human:false}));
  }else{
    const unchanged=await read();assert.equal(unchanged.cash,initial.cash);assert.equal(unchanged.bank,initial.bank);assert.equal(unchanged.history.length,0);
    console.log("U5G_DICE "+JSON.stringify({mode,widths:[1440,768,375],unconfigured:true,disabled:true,human:false}));
  }
  await viewport(cdp,1440,900);await top(cdp);
}

/* U5g.2: real shared High/Low table, original first-card comparison and
   native confirmation. Both before/after use the same unseeded cash and server RNG. */
async function highLowOffice(cdp,mode,manifest){
  await click(cdp,"#facility-tab-games");
  await until(cdp,"document.querySelector('#facility-pane-games')?.hidden===false&&document.querySelector('#arcade-highlow-quote')?.textContent.includes('本局基本輸贏')","High/Low facility ready");
  const read=()=>evaluate(cdp,`(async()=>{
    const r=await fetch('/api/state');if(!r.ok)throw Error('HTTP '+r.status);
    const s=await r.json(),d=s.arcadeHighLow,p=document.querySelector('#arcade-highlow-panel');
    const q=p.querySelector('#arcade-highlow-guess'),b=p.querySelector('#arcade-highlow-submit'),bounds=p.getBoundingClientRect();
    const controls=[...p.querySelectorAll('select,button,summary')].map(e=>{const x=e.getBoundingClientRect();return {height:x.height,inside:x.left>=bounds.left-1&&x.right<=bounds.right+1}});
    return {available:d.available,cash:s.character.money,bank:s.character.bank,history:d.history,
      previous:d.previousCard,count:d.cardCount,recent:d.recentCards,stake:d.stake,tie:d.tieMultiplier,readyAt:d.readyAt,
      options:[...q.options].map(x=>x.value),guess:q.value,disabled:b.disabled,
      status:p.querySelector('#arcade-highlow-status').textContent,table:p.querySelector('#arcade-highlow-table').textContent,
      quote:p.querySelector('#arcade-highlow-quote').textContent,result:p.querySelector('#arcade-highlow-result').textContent,
      rows:p.querySelectorAll('#arcade-highlow-history li').length,border:getComputedStyle(p.querySelector('#arcade-highlow-quote')).borderLeftWidth,
      tableRadius:getComputedStyle(p.querySelector('#arcade-highlow-table')).borderTopLeftRadius,controls};
  })()`);
  const initial=await read();
  assert.equal(initial.available,mode==="solo");assert.equal(initial.history.length,0);assert.equal(initial.previous,null);
  assert.equal(initial.count,1);assert.deepEqual(initial.recent,[1]);assert.equal(initial.stake,10000);assert.equal(initial.tie,2);
  assert.ok(initial.cash>=initial.stake);assert.equal(initial.guess,"hi");assert.deepEqual(initial.options,["hi","low"]);
  for(const [width,height] of SIZES){
    await viewport(cdp,width,height);const x=await read();
    assert.equal(x.disabled,mode!=="solo");assert.equal(x.rows,0);
    assert.match(x.table,/未設定（原版首次比較值0）/);assert.match(x.table,/累積 1 張/);
    assert.match(x.quote,/10,000/);assert.match(x.quote,/20,000/);assert.match(x.result,/尚未玩過/);
    assert.match(x.status,mode==="solo"?/可進行下一局/:/沒有遊樂中心/);
    if(VARIANT==="after"){assert.equal(x.border,"3px");assert.equal(x.tableRadius,"8px");assert.ok(x.controls.every(c=>c.height>=44&&c.inside),JSON.stringify(x.controls));}
    await evaluate(cdp,"document.querySelector('#arcade-highlow-quote').scrollIntoView({behavior:'instant',block:'center'});true");
    await capture(cdp,mode+"-highlow-quote-"+width,manifest);
  }
  await click(cdp,"#arcade-highlow-panel .explain>summary");
  assert.equal(await evaluate(cdp,"document.querySelector('#arcade-highlow-panel .explain').open"),true);
  await click(cdp,"#arcade-highlow-panel .explain>summary");
  if(mode==="solo"){
    const native=cdp.expectConfirm("這局選擇比");
    const [prompt]=await Promise.all([native,click(cdp,"#arcade-highlow-submit")]);
    assert.match(prompt,/10,000/);assert.match(prompt,/比較為0/);
    await until(cdp,"document.querySelector('#result-dialog')?.open&&document.querySelector('#result-dialog-message')?.textContent.includes('High／Low 抽到')","real High/Low receipt");
    await closeResult(cdp);
    const played=await read(),round=played.history[0];
    assert.equal(played.history.length,1);assert.equal(played.rows,1);
    assert.equal(round.guess,"hi");assert.equal(round.previousCard,null);
    assert.ok(Number.isInteger(round.drawnCard)&&round.drawnCard>=1&&round.drawnCard<=5);
    assert.equal(round.cardsBefore,1);assert.equal(round.cardsAfter,2);
    assert.equal(round.stake,10000);assert.equal(round.tie,false);assert.equal(round.won,true);assert.equal(round.delta,10000);
    assert.equal(played.cash,initial.cash+round.delta);assert.equal(played.bank,initial.bank);
    assert.equal(played.previous,round.drawnCard);assert.equal(played.count,2);assert.deepEqual(played.recent,[1,round.drawnCard]);
    assert.equal(played.readyAt,round.playedAt+600000);assert.equal(played.disabled,true);
    assert.match(played.status,/冷卻中/);assert.match(played.result,/獲勝/);
    for(const [width,height] of SIZES){
      await viewport(cdp,width,height);
      await evaluate(cdp,"document.querySelector('#arcade-highlow-result').scrollIntoView({behavior:'instant',block:'center'});true");
      await capture(cdp,mode+"-highlow-result-"+width,manifest);
    }
    const url=await evaluate(cdp,"location.href");await navigate(cdp,url);
    await until(cdp,"document.querySelector('#game')?.hidden===false&&document.querySelectorAll('#town-map button.map-cell').length===192","High/Low reload");
    await click(cdp,"#facility-tab-games");
    await until(cdp,"document.querySelector('#arcade-highlow-history')?.querySelectorAll('li').length===1","persisted High/Low row");
    const restored=await read();assert.deepEqual(restored.history,played.history);assert.deepEqual(restored.recent,played.recent);
    assert.equal(restored.cash,played.cash);assert.equal(restored.bank,played.bank);assert.equal(restored.disabled,true);
    console.log("U5G_HIGHLOW "+JSON.stringify({mode,widths:[1440,768,375],nativeConfirm:true,realRng:true,firstComparison:0,drawnCard:round.drawnCard,stake:round.stake,delta:round.delta,cashBefore:initial.cash,cashAfter:played.cash,cooldownMs:600000,reload:true,human:false}));
  }else{
    const unchanged=await read();assert.equal(unchanged.cash,initial.cash);assert.equal(unchanged.bank,initial.bank);
    assert.deepEqual(unchanged.history,initial.history);assert.deepEqual(unchanged.recent,initial.recent);
    console.log("U5G_HIGHLOW "+JSON.stringify({mode,widths:[1440,768,375],unconfigured:true,disabled:true,human:false}));
  }
  await viewport(cdp,1440,900);await top(cdp);
}

/* U5g.3: real mode switching, three independent tables and native confirmation.
   No seeded cash or RNG; the third original mode may win or lose. */
async function donutsOffice(cdp,mode,manifest){
  await click(cdp,"#facility-tab-games");
  await until(cdp,"document.querySelector('#facility-pane-games')?.hidden===false&&document.querySelector('#arcade-donuts-quote')?.textContent.includes('中獎收入')","donuts facility ready");
  const read=()=>evaluate(cdp,`(async()=>{
    const r=await fetch('/api/state');if(!r.ok)throw Error('HTTP '+r.status);
    const s=await r.json(),d=s.arcadeDonuts,p=document.querySelector('#arcade-donuts-panel');
    const q=p.querySelector('#arcade-donuts-mode'),b=p.querySelector('#arcade-donuts-submit'),bounds=p.getBoundingClientRect();
    const controls=[...p.querySelectorAll('select,button,summary')].map(e=>{const x=e.getBoundingClientRect();return {height:x.height,inside:x.left>=bounds.left-1&&x.right<=bounds.right+1}});
    return {available:d.available,cash:s.character.money,bank:s.character.bank,modes:d.modes,
      selected:q.value,options:[...q.options].map(x=>x.value),disabled:b.disabled,
      status:p.querySelector('#arcade-donuts-status').textContent,table:p.querySelector('#arcade-donuts-table').textContent,
      quote:p.querySelector('#arcade-donuts-quote').textContent,result:p.querySelector('#arcade-donuts-result').textContent,
      rows:p.querySelectorAll('#arcade-donuts-history li').length,border:getComputedStyle(p.querySelector('#arcade-donuts-quote')).borderLeftWidth,
      tableRadius:getComputedStyle(p.querySelector('#arcade-donuts-table')).borderTopLeftRadius,controls};
  })()`);
  const ids=["donus","donus2","donus3"],units=[10000,20000,100000],faces=[5,5,3],waits=[5000,600000,600000];
  const money=n=>new Intl.NumberFormat("zh-TW").format(n)+" 元";
  const select=async i=>{
    await evaluate(cdp,"document.querySelector('#arcade-donuts-mode').focus({preventScroll:true});true");
    assert.equal(await evaluate(cdp,"document.activeElement.id"),"arcade-donuts-mode");
    for(const [key,code] of [["Home",36],...Array.from({length:i},()=>["ArrowDown",40])])
      for(const type of ["keyDown","keyUp"])await cdp.send("Input.dispatchKeyEvent",{type,key,code:key,windowsVirtualKeyCode:code});
    await until(cdp,"document.querySelector('#arcade-donuts-mode').value==="+JSON.stringify(ids[i]),"native donut mode "+ids[i]);
  };
  const initial=await read();
  assert.equal(initial.available,mode==="solo");assert.deepEqual(initial.options,ids);
  assert.deepEqual(initial.modes.map(d=>d.mode),ids);
  for(let i=0;i<3;i++){
    const d=initial.modes[i];assert.equal(d.unit,units[i]);assert.equal(d.faces,faces[i]);
    assert.equal(d.rule,i===2?"same":"different");assert.equal(d.cooldownMs,waits[i]);
    assert.equal(d.previousCard,null);assert.equal(d.cardCount,1);assert.deepEqual(d.recentCards,[1]);
    assert.equal(d.risk,units[i]);assert.equal(d.winAmount,units[i]);assert.deepEqual(d.history,[]);
  }
  for(let i=0;i<3;i++){
    await select(i);
    for(const [width,height] of SIZES){
      await viewport(cdp,width,height);const x=await read();
      assert.equal(x.selected,ids[i]);assert.equal(x.disabled,mode!=="solo"||x.cash<units[i]);assert.equal(x.rows,0);
      assert.ok(x.table.includes("首次比較"+(i===2?1:0)+"點")&&x.table.includes("累積 1 張"));
      assert.ok(x.quote.includes("中獎收入 "+money(units[i]))&&x.quote.includes("未中扣除 "+money(units[i])));
      assert.match(x.result,/還沒有此模式/);assert.match(x.status,mode==="solo"?/已可抽牌/:/沒有遊樂中心/);
      if(VARIANT==="after"){assert.equal(x.border,"3px");assert.equal(x.tableRadius,"8px");assert.ok(x.controls.every(c=>c.height>=44&&c.inside),JSON.stringify(x.controls));}
      await evaluate(cdp,"document.querySelector('#arcade-donuts-quote').scrollIntoView({behavior:'instant',block:'center'});true");
      await capture(cdp,mode+"-donuts-"+ids[i]+"-quote-"+width,manifest);
    }
  }
  await click(cdp,"#arcade-donuts-panel .explain>summary");
  assert.equal(await evaluate(cdp,"document.querySelector('#arcade-donuts-panel .explain').open"),true);
  await click(cdp,"#arcade-donuts-panel .explain>summary");
  if(mode==="solo"){
    const rounds=[];
    for(let i=0;i<3;i++){
      await select(i);const before=await read();assert.ok(before.cash>=units[i]);assert.equal(before.disabled,false);
      const native=cdp.expectConfirm("確認在");
      const [prompt]=await Promise.all([native,click(cdp,"#arcade-donuts-submit")]);
      assert.ok(prompt.includes("猜中最多獲得 "+money(units[i]))&&prompt.includes("猜錯扣除 "+money(units[i])));
      await until(cdp,"document.querySelector('#result-dialog')?.open&&document.querySelector('#result-dialog-message')?.textContent.includes('原版抽牌 "+ids[i]+"')","real donut receipt "+ids[i]);
      await closeResult(cdp);
      const played=await read(),d=played.modes[i],round=d.history[0];
      assert.equal(d.history.length,1);assert.equal(played.rows,1);assert.equal(round.mode,ids[i]);
      assert.equal(round.previousCard,null);assert.ok(Number.isInteger(round.drawnCard)&&round.drawnCard>=1&&round.drawnCard<=faces[i]);
      assert.equal(round.cardsBefore,1);assert.equal(round.risk,units[i]);assert.equal(round.winAmount,units[i]);
      assert.equal(round.won,i<2||round.drawnCard===1);assert.equal(round.delta,round.won?units[i]:-units[i]);
      assert.equal(round.cardsAfter,i<2||!round.won?2:1);assert.equal(d.previousCard,round.drawnCard);
      assert.equal(d.cardCount,round.cardsAfter);assert.deepEqual(d.recentCards,round.cardsAfter===2?[1,round.drawnCard]:[round.drawnCard]);
      assert.equal(d.readyAt,round.playedAt+waits[i]);if(i>0)assert.equal(played.disabled,true);
      assert.equal(played.cash,before.cash+round.delta);assert.equal(played.bank,initial.bank);
      assert.deepEqual(played.modes.filter((_,j)=>j!==i),before.modes.filter((_,j)=>j!==i));
      assert.match(played.result,round.won?/獲勝/:/失敗/);
      rounds.push(round);
      await evaluate(cdp,"document.querySelector('#arcade-donuts-result').scrollIntoView({behavior:'instant',block:'center'});true");
      await capture(cdp,mode+"-donuts-"+ids[i]+"-result-375",manifest);
    }
    const played=await read(),url=await evaluate(cdp,"location.href");await navigate(cdp,url);
    await until(cdp,"document.querySelector('#game')?.hidden===false&&document.querySelectorAll('#town-map button.map-cell').length===192","donut reload");
    await click(cdp,"#facility-tab-games");await until(cdp,"document.querySelector('#arcade-donuts-quote')?.textContent.includes('中獎收入')","donut reloaded");
    for(let i=0;i<3;i++){await select(i);const restored=await read();assert.equal(restored.rows,1);assert.deepEqual(restored.modes,played.modes);assert.equal(restored.cash,played.cash);assert.equal(restored.bank,played.bank);}
    console.log("U5G3_DONUTS "+JSON.stringify({mode,widths:[1440,768,375],nativeConfirm:true,realRng:true,rounds,cashBefore:initial.cash,cashAfter:played.cash,independentTables:true,reload:true,human:false}));
  }else{
    const unchanged=await read();assert.equal(unchanged.cash,initial.cash);assert.equal(unchanged.bank,initial.bank);assert.deepEqual(unchanged.modes,initial.modes);
    console.log("U5G3_DONUTS "+JSON.stringify({mode,widths:[1440,768,375],unconfigured:true,disabled:true,human:false}));
  }
  await viewport(cdp,1440,900);await top(cdp);
}

/* U5g.4: instant lottery real positions, leading zero/repeated digits,
   native confirmation, server draw/settlement and same-player cooldown. */
async function instantLotoOffice(cdp,mode,manifest){
  await click(cdp,"#facility-tab-games");
  await until(cdp,"document.querySelector('#facility-pane-games')?.hidden===false&&document.querySelector('#arcade-loto-quote')?.textContent.includes('所選號碼')","instant lottery facility ready");
  const read=()=>evaluate(cdp,`(async()=>{
    const r=await fetch('/api/state');if(!r.ok)throw Error('HTTP '+r.status);
    const s=await r.json(),d=s.instantLoto,p=document.querySelector('#arcade-loto-panel');
    const selectors=[...p.querySelectorAll('.arcade-loto-digit')],stake=p.querySelector('#arcade-loto-stake'),b=p.querySelector('#arcade-loto-submit'),bounds=p.getBoundingClientRect();
    const controls=[...p.querySelectorAll('select,button,summary')].map(e=>{const x=e.getBoundingClientRect();return {height:x.height,inside:x.left>=bounds.left-1&&x.right<=bounds.right+1}});
    return {available:d.available,cash:s.character.money,bank:s.character.bank,loto:d,
      digits:selectors.map(e=>Number(e.value)),options:selectors.map(e=>[...e.options].map(o=>Number(o.value))),
      stake:Number(stake.value),stakes:[...stake.options].map(o=>Number(o.value)),disabled:b.disabled,
      status:p.querySelector('#arcade-loto-status').textContent,quote:p.querySelector('#arcade-loto-quote').textContent,
      result:p.querySelector('#arcade-loto-result').textContent,historyText:p.querySelector('#arcade-loto-history').textContent,
      rows:p.querySelectorAll('#arcade-loto-history li').length,border:getComputedStyle(p.querySelector('#arcade-loto-quote')).borderLeftWidth,
      columns:getComputedStyle(p.querySelector('.retail-filters')).gridTemplateColumns.split(' ').length,controls};
  })()`);
  const digits=[0,1,1,2,0,3],rates=[500,1000,5000,10000,50000,100000],multipliers=[0,2,5,20,100,500,1000],amount=500;
  const money=n=>new Intl.NumberFormat("zh-TW").format(n)+" 元";
  const initial=await read();
  assert.equal(initial.available,mode==="solo");assert.equal(initial.loto.digits,6);
  assert.deepEqual(initial.stakes,rates);assert.deepEqual(initial.loto.rates,rates);assert.deepEqual(initial.loto.multipliers,multipliers);
  assert.equal(initial.loto.cooldownMs,180000);assert.equal(initial.loto.readyAt,null);assert.deepEqual(initial.loto.history,[]);
  assert.deepEqual(initial.options,Array.from({length:6},()=>Array.from({length:10},(_,i)=>i)));
  await viewport(cdp,375,812);
  const visibility=[];
  for(let i=0;i<6;i++){
    const selector="#arcade-loto-digit-"+(i+1);
    visibility.push(await instantLotoVisibleControl(cdp,selector,mode,manifest));
    await evaluate(cdp,"document.querySelector("+JSON.stringify(selector)+").focus({preventScroll:true});true");
    assert.equal(await evaluate(cdp,"document.activeElement.id"),selector.slice(1));
    for(const [key,code] of [["Home",36],...Array.from({length:digits[i]},()=>["ArrowDown",40])])
      for(const type of ["keyDown","keyUp"])await cdp.send("Input.dispatchKeyEvent",{type,key,code:key,windowsVirtualKeyCode:code});
    await until(cdp,"document.querySelector("+JSON.stringify(selector)+").value==="+JSON.stringify(String(digits[i])),"native lottery digit "+(i+1));
  }
  visibility.push(await instantLotoVisibleControl(cdp,"#arcade-loto-stake",mode,manifest));
  console.log("U5G4_LOTO_375_VISIBILITY "+JSON.stringify({mode,variant:VARIANT,visibility}));
  await evaluate(cdp,"document.querySelector('#arcade-loto-stake').focus({preventScroll:true});true");
  for(const type of ["keyDown","keyUp"])await cdp.send("Input.dispatchKeyEvent",{type,key:"Home",code:"Home",windowsVirtualKeyCode:36});
  await until(cdp,"document.querySelector('#arcade-loto-stake').value==='500'","native lottery stake");
  for(const [width,height] of SIZES){
    await viewport(cdp,width,height);const x=await read();
    assert.deepEqual(x.digits,digits);assert.equal(x.stake,amount);assert.equal(x.rows,0);
    assert.equal(x.disabled,mode!=="solo"||x.cash<amount);
    assert.ok(x.quote.includes("所選號碼 "+digits.join(""))&&x.quote.includes("下注 "+money(amount))&&x.quote.includes("0位中獎會損失 "+money(amount))&&x.quote.includes("最高發還 "+money(amount*1000)));
    assert.match(x.status,mode==="solo"?/可立即開獎/:/沒有遊樂中心/);
    assert.match(x.result,/尚無本人六位數樂透紀錄/);
    if(VARIANT==="after"){assert.equal(x.border,"3px");assert.equal(x.columns,width<=700?3:6);assert.ok(x.controls.every(c=>c.height>=44&&c.inside),JSON.stringify(x.controls));}
    await evaluate(cdp,"document.querySelector('#arcade-loto-quote').scrollIntoView({behavior:'instant',block:'center'});true");
    await capture(cdp,mode+"-instant-loto-quote-"+width,manifest);
  }
  await click(cdp,"#arcade-loto-panel .explain>summary");
  assert.equal(await evaluate(cdp,"document.querySelector('#arcade-loto-panel .explain').open"),true);
  await click(cdp,"#arcade-loto-panel .explain>summary");
  if(mode==="solo"){
    const before=await read();assert.ok(before.cash>=amount);assert.equal(before.disabled,false);
    const native=cdp.expectConfirm("確認以現金");
    const [prompt]=await Promise.all([native,click(cdp,"#arcade-loto-submit")]);
    assert.ok(prompt.includes(money(amount))&&prompt.includes(digits.join("")));
    await until(cdp,"document.querySelector('#result-dialog')?.open===true&&document.querySelector('#result-dialog-message')?.textContent.includes('六位數樂透：你的 "+digits.join("")+"')","real instant lottery receipt");
    await closeResult(cdp);await until(cdp,"document.querySelector('#result-dialog')?.open===false","lottery receipt closed");
    const played=await read(),r=played.loto.history[0];
    assert.equal(played.loto.history.length,1);assert.equal(played.rows,1);
    assert.deepEqual(r.chosenDigits,digits);assert.equal(r.stake,amount);
    assert.equal(r.drawnDigits.length,6);assert.ok(r.drawnDigits.every(n=>Number.isInteger(n)&&n>=0&&n<=9));
    const matches=r.drawnDigits.filter((n,i)=>n===digits[i]).length;
    assert.equal(r.matches,matches);assert.equal(r.multiplier,multipliers[matches]);assert.equal(r.gross,amount*r.multiplier);assert.equal(r.delta,r.gross-amount);
    assert.equal(played.cash,before.cash+r.delta);assert.equal(played.bank,before.bank);
    assert.equal(played.loto.readyAt,r.playedAt+180000);assert.equal(played.loto.totalPlays,initial.loto.totalPlays+1);assert.equal(played.disabled,true);
    assert.match(played.status,/最後一位玩樂透的仍是本人/);
    assert.ok(played.result.includes(digits.join("")+"/"+r.drawnDigits.join(""))||played.result.includes(digits.join("")+"／"+r.drawnDigits.join("")));
    assert.ok(played.result.includes(money(r.gross))&&played.historyText.includes(digits.join("")));
    for(const [width,height] of SIZES){
      await viewport(cdp,width,height);
      await evaluate(cdp,"document.querySelector('#arcade-loto-result').scrollIntoView({behavior:'instant',block:'center'});true");
      await capture(cdp,mode+"-instant-loto-result-"+width,manifest);
    }
    const url=await evaluate(cdp,"location.href");await navigate(cdp,url);
    await until(cdp,"document.querySelector('#game')?.hidden===false&&document.querySelectorAll('#town-map button.map-cell').length===192","lottery reload");
    await click(cdp,"#facility-tab-games");await until(cdp,"document.querySelector('#arcade-loto-history')?.querySelectorAll('li').length===1","lottery persisted row");
    const restored=await read();assert.deepEqual(restored.loto,played.loto);assert.equal(restored.cash,played.cash);assert.equal(restored.bank,played.bank);assert.equal(restored.disabled,true);
    console.log("U5G4_INSTANT_LOTO "+JSON.stringify({mode,widths:[1440,768,375],nativeConfirm:true,realRng:true,round:r,cashBefore:before.cash,cashAfter:played.cash,bankUnchanged:true,cooldownMs:180000,reload:true,human:false}));
  }else{
    const x=await read();assert.equal(x.cash,initial.cash);assert.equal(x.bank,initial.bank);assert.deepEqual(x.loto,initial.loto);
    console.log("U5G4_INSTANT_LOTO "+JSON.stringify({mode,widths:[1440,768,375],unconfigured:true,disabled:true,human:false}));
  }
  await viewport(cdp,1440,900);await top(cdp);
}

// Real scroll geometry and hit-testing; do not use focus as evidence of pointer reachability.
// The old runtime remains an observational baseline, not a forced failure.
async function instantLotoVisibleControl(cdp,selector,mode,manifest){
  await evaluate(cdp,"document.querySelector("+JSON.stringify(selector)+").closest('label').scrollIntoView({behavior:'instant',block:'start',inline:'nearest'});true");
  await pause(300);
  const witness=await evaluate(cdp,`(()=>{
    const e=document.querySelector(${JSON.stringify(selector)}),label=e.closest('label'),r=e.getBoundingClientRect(),l=label.getBoundingClientRect();
    const x=r.left+r.width/2,y=r.top+r.height/2;
    const hit=document.elementFromPoint(x,y);
    const topHit=document.elementFromPoint(l.left+l.width/2,l.top+Math.min(8,l.height/2));
    const overlays=['#compact-status','#facility-tabs'].map(id=>{
      const node=document.querySelector(id),b=node.getBoundingClientRect();
      return {id,top:b.top,bottom:b.bottom,visible:node.checkVisibility()};
    });
    return {id:e.id,labelTop:l.top,controlTop:r.top,controlBottom:r.bottom,
      hit:hit?.id||hit?.tagName,labelHit:topHit?.id||topHit?.tagName,
      controlReachable:hit===e||e.contains(hit),labelReachable:topHit===label||label.contains(topHit),
      width:innerWidth,height:innerHeight,overlays};
  })()`);
  if(VARIANT==="after"){
    assert.equal(witness.width,375);
    assert.ok(witness.labelTop>=0&&witness.controlBottom<=witness.height,JSON.stringify(witness));
    assert.ok(witness.controlReachable&&witness.labelReachable,JSON.stringify(witness));
  }
  if(/digit-[14]$|stake$/.test(selector))await capture(cdp,mode+"-instant-loto-visible-"+selector.slice(1)+"-375",manifest);
  return witness;
}
