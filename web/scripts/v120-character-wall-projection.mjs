// V118 independent multi wall-clock oracle; reused V114 Chrome and theme assertions.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { CREATE_FORM_READY_EXPRESSION } from "./helpers/browser-readiness.mjs";

const WEB_ROOT=resolve(process.env.U_VISUAL_ROOT||resolve(dirname(fileURLToPath(import.meta.url)),".."));
const VARIANT=process.env.U_VISUAL_VARIANT||"after";
assert.ok(["before","after"].includes(VARIANT),"explicit evidence variant");
const CAPTURE=process.env.U_VISUAL_CAPTURE_DIR?resolve(process.env.U_VISUAL_CAPTURE_DIR):null;
const pause=ms=>new Promise(ok=>setTimeout(ok,ms));
async function startWeb(dir,shift){
 const preload="const real=Date.now.bind(Date);const shift="+JSON.stringify(shift)+";Date.now=()=>real()+shift;";
 const child=spawn(process.execPath,["--import","data:text/javascript,"+encodeURIComponent(preload),"src/server.mjs"],{cwd:WEB_ROOT,env:{...process.env,GAME_MODE:"multi",HOST:"127.0.0.1",PORT:"0",DATA_DIR:dir,GAME_TIMEZONE:"Asia/Taipei"}});
 let output="",stdout="";child.stdout.on("data",x=>{stdout+=x;output+=x;});child.stderr.on("data",x=>output+=x);
 for(let i=0;i<100;i++){
  if(child.exitCode!==null)break;
  const url=stdout.match(/^TOWN Web \[multi\] (http:\/\/127\.0\.0\.1:[1-9]\d*)\r?\n/m)?.[1];
  if(url){try{if((await fetch(url+"/api/state",{signal:AbortSignal.timeout(350)})).ok)return {url,async stop(){if(child.exitCode!==null)return;const done=new Promise(ok=>child.once("exit",ok));child.kill();await Promise.race([done,pause(1500)]);}};}catch{}}
  await pause(100);
 }
 child.kill();throw Error("multi server startup failed: "+output);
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
  return evaluate(cdp,"(async()=>{const r=await fetch('/api/state');if(!r.ok)throw Error('HTTP '+r.status);const s=await r.json();return {mode:s.mode,ms:s.gameTimeMs,zone:s.gameTimeZone,name:s.character?.name??null,town:s.towns?.find(t=>t.id===s.character?.townId)?.name,character:s.character,maxBody:s.maxBodyEnergy,maxBrain:s.maxBrainEnergy}})()");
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

async function navigate(cdp,url){const result=await cdp.send("Page.navigate",{url});assert.ok(!result.errorText,result.errorText);}
const boundaries={10:["morning","day"],16:["day","sunset"],18:["sunset","evening"]};
const hour=Number(process.env.V118_BOUNDARY),pair=boundaries[hour];assert.ok(pair);
const actors=[{username:"v118_alpha",password:"v118-alpha-password",name:"V120甲居民",deposit:11,delta:3,zone:"America/Los_Angeles",size:[1440,900]},{username:"v118_beta",password:"v118-beta-password",name:"V120乙居民",deposit:22,delta:7,zone:"Asia/Tokyo",size:[375,812]}];
const stats=Object.fromEntries(["kokugo","suugaku","rika","syakai","eigo","ongaku","bijutu","looks","tairyoku","kenkou","speed","power","wanryoku","kyakuryoku","love","unique","etti"].map(k=>[k,20]));
async function api(web,route,body,cookie){
 const response=await fetch(web.url+"/api/"+route,{method:body===undefined?"GET":"POST",headers:{...(body===undefined?{}:{"Content-Type":"application/json"}),...(cookie?{Cookie:cookie}:{})},body:body===undefined?undefined:JSON.stringify(body)});
 return {status:response.status,result:await response.json(),cookie:response.headers.get("set-cookie")?.split(";")[0]};
}
const observe=cdp=>evaluate(cdp,"(()=>({wall:Date.now(),timeOrigin:performance.timeOrigin,phase:document.documentElement.dataset.townTime,visible:document.querySelector('#game')?.hidden===false,soloHidden:document.querySelector('#solo-time-panel')?.hidden===true,zone:Intl.DateTimeFormat().resolvedOptions().timeZone,clock:Date.parse(document.querySelector('#town-page-time').dateTime),clockText:document.querySelector('#town-page-time').textContent,clockExpected:new Intl.DateTimeFormat('zh-TW',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(document.querySelector('#town-page-time').dateTime)),town:document.querySelector('#town-page-name').textContent,api:performance.getEntriesByType('resource').filter(e=>e.name.includes('/api/')).map(e=>({url:new URL(e.name).pathname,end:e.responseEnd}))}))()");
async function assertProjection(cdp,server,expectedAssets,expectedStats){
 const actual=await evaluate(cdp,"(()=>{const text=id=>document.getElementById(id).textContent;const ids=['character-name','money','bank','body-energy','brain-energy','compact-character-name','compact-money','compact-bank','compact-body-energy','compact-brain-energy'];return {fields:ids.map(text),counts:ids.map(id=>document.querySelectorAll('#'+id).length),bars:['compact-body-bar','compact-brain-bar'].map(id=>document.getElementById(id).value),groups:[...document.querySelectorAll('#attributes .ability-group h4')].map(e=>e.textContent),values:[...document.querySelectorAll('#attributes .ability-row-line strong')].map(e=>Number(e.textContent)),widths:[...document.querySelectorAll('#attributes .ability-track span')].map(e=>parseFloat(e.style.width)),selected:document.querySelector('#profile-view-tabs button[aria-selected=true]')?.id};})()");
 const ch=server.character;
 assert.equal(ch.money,expectedAssets.money);assert.equal(ch.bank,expectedAssets.bank);assert.deepEqual(ch.stats,expectedStats);
 const money=n=>new Intl.NumberFormat("zh-TW").format(n)+" 元";
 const body=ch.bodyEnergy+" / "+server.maxBody,brain=ch.brainEnergy+" / "+server.maxBrain;
 assert.deepEqual(actual.fields,[ch.name,money(ch.money),money(ch.bank),body,brain,ch.name,money(ch.money),money(ch.bank),body,brain]);
 assert.deepEqual(actual.counts,Array(10).fill(1));
 const bar=(v,m)=>m>0?Math.max(0,Math.min(100,v/m*100)):0;
 assert.deepEqual(actual.bars,[bar(ch.bodyEnergy,server.maxBody),bar(ch.brainEnergy,server.maxBrain)]);
 assert.deepEqual(actual.groups,["頭腦","身體","其他"]);
 const order=["kokugo","suugaku","rika","syakai","eigo","ongaku","bijutu","looks","tairyoku","kenkou","speed","power","wanryoku","kyakuryoku","love","unique","etti"];
 const values=order.map(k=>expectedStats[k]),max=Math.max(1,...values);
 assert.deepEqual(actual.values,values);assert.deepEqual(actual.widths,values.map(v=>Number((v/max*100).toFixed(2))));
 assert.equal(actual.selected,"profile-tab-status");
 return actual;
}
function assertClock(sample,server,phase,shift){
 // Chrome and Node use different ICU space glyphs; verify exact Chrome locale output, not normalized text.
 assert.equal(sample.town,server.town);assert.ok(Number.isFinite(sample.clock));assert.equal(sample.clockText,sample.clockExpected);assert.equal(expectedPhase(sample.clock),phase);
 assert.ok(Math.abs(sample.clock-(sample.wall+shift))<3000,"heading clock must follow server-authoritative elapsed time");
}
test("V120 M299 U3a U4a multi projection and server-authoritative "+hour+":00: two legal independent accounts and browser zones, actual elapsed time, no clock changes",{timeout:150000},async()=>{
 const root=mkdtempSync(join(tmpdir(),"town-v118-wall-"));let web=null;const clients=[];
 try{
  for(const actor of actors){
   const chrome=await openChrome(join(root,actor.username));clients.push({actor,chrome});
   await chrome.send("Page.enable");await chrome.send("Runtime.enable");await chrome.send("Network.enable");
   await chrome.send("Emulation.setTimezoneOverride",{timezoneId:actor.zone});await setViewport(chrome,...actor.size);
  }
  const tomorrow=Math.floor((Date.now()+8*3600000)/86400000)*86400000-8*3600000+86400000;
  const boundary=tomorrow+hour*3600000,shift=boundary-Date.now()-36000;
  assert.ok(shift>0&&shift<3*86400000);
  // Single immutable process-local initial server-clock offset. The server
  // still uses its normal multi Date.now path; real elapsed time drives it.
  // No browser clock patch, solo offset, DB time fixture or mutation after start.
  web=await startWeb(join(root,"multi"),shift);
  for(const c of clients){
   const {actor,chrome}=c;
   const reg=await api(web,"register",{username:actor.username,password:actor.password});assert.equal(reg.status,200);assert.ok(reg.cookie);c.cookie=reg.cookie;
   const actorStats={...stats,power:stats.power+actor.delta,love:stats.love-actor.delta};c.actorStats=actorStats;
   const made=await api(web,"character",{name:actor.name,gender:"other",stats:actorStats},reg.cookie);assert.equal(made.status,200,JSON.stringify(made.result));assert.equal(made.result.character.name,actor.name);assert.equal(made.result.gameTimeOffsetMs,0);
   assert.deepEqual(made.result.character.stats,actorStats);
   const before=made.result.character;assert.ok(before.money>=actor.deposit);assert.equal(before.bank,0);
   const deposited=await api(web,"bank",{action:"deposit",amount:actor.deposit},reg.cookie);assert.equal(deposited.status,200);
   assert.equal(deposited.result.character.money,before.money-actor.deposit);assert.equal(deposited.result.character.bank,actor.deposit);
   c.assets={money:before.money-actor.deposit,bank:actor.deposit};
   const denied=await api(web,"solo/time/advance",{preset:"5m"},reg.cookie);assert.equal(denied.status,403);assert.match(JSON.stringify(denied.result),/只有單機模式可以快轉時間/);
   const [name,value]=reg.cookie.split("=");const cookieSet=await chrome.send("Network.setCookie",{name,value,url:web.url,path:"/",httpOnly:true,sameSite:"Lax"});assert.equal(cookieSet.success,true);
  }
  const anonymous=await api(web,"state");assert.equal(anonymous.status,200);assert.equal(anonymous.result.user,null);assert.equal(anonymous.result.character,null);
  await Promise.all(clients.map(async c=>{
   const {actor,chrome}=c;await navigate(chrome,web.url);
   await until(chrome,"document.querySelector('#game')?.hidden===false&&document.querySelectorAll('#town-map button.map-cell').length===192","actual multiplayer map");
   await assertViewport(chrome,actor.size[0]);await assertTheme(chrome,pair[0],"#town-map");
   c.s0=await state(chrome);c.projection0=await assertProjection(chrome,c.s0,c.assets,c.actorStats);c.initial=await observe(chrome);assertClock(c.initial,c.s0,pair[0],shift);
   assert.equal(c.s0.mode,"multi");assert.equal(c.s0.name,actor.name);assert.equal(c.s0.zone,"Asia/Taipei");
   assert.equal(c.initial.zone,actor.zone);assert.equal(c.initial.soloHidden,true);assert.equal(c.initial.phase,pair[0]);assert.equal(c.initial.visible,true);
   assert.ok(c.s0.ms<boundary&&boundary-c.s0.ms<=37000);assert.ok(Math.abs(c.s0.ms-(c.initial.wall+shift))<3000);
  }));
  const deadline=Date.now()+50000;
  await Promise.all(clients.map(async c=>{
   const {chrome,initial}=c;
   while(Date.now()<deadline){
    const sample=await observe(chrome);assert.equal(sample.timeOrigin,initial.timeOrigin);assert.equal(sample.visible,true);assert.equal(sample.soloHidden,true);
    if(sample.phase===pair[1]){c.observed=sample;break;}assert.equal(sample.phase,pair[0]);await pause(250);
   }
   assert.ok(c.observed,"wall crossing must repaint independently");assert.ok(c.observed.wall+shift>=boundary-1000&&c.observed.wall+shift<=boundary+8000);
   assert.deepEqual(c.observed.api,initial.api,"no new server fetch required during observed boundary");
   assertClock(c.observed,c.s0,pair[1],shift);
   await assertTheme(chrome,pair[1],"#town-map");c.s1=await state(chrome);c.projection1=await assertProjection(chrome,c.s1,c.assets,c.actorStats);c.end=await observe(chrome);assertClock(c.end,c.s1,pair[1],shift);
   assert.equal(c.s1.name,c.actor.name);assert.equal(c.s1.mode,"multi");assert.equal(c.s1.zone,"Asia/Taipei");assert.ok(c.s1.ms>=boundary);assert.equal(expectedPhase(c.s1.ms),pair[1]);assert.equal(c.end.timeOrigin,initial.timeOrigin);
   assert.ok(Math.abs((c.s1.ms-c.s0.ms)-(c.end.wall-initial.wall))<3000);
  }));
  assert.ok(Math.abs(clients[0].observed.wall-clients[1].observed.wall)<5000,"both sessions follow same server phase");
  console.log("V120_CHARACTER_WALL "+JSON.stringify({hour,pair,shift,boundary,clients:clients.map(({actor,initial,observed,s0,s1,projection0,projection1})=>({name:actor.name,zone:actor.zone,viewport:actor.size,initial,observed,s0,s1,projection0,projection1})),serverClockInitialShift:true,realElapsed:true,noFurtherClockMutation:true,soloAdvanceDenied:2,anonymousIsolation:true,noReload:true,noBrowserClockPatch:true,human:false}));
 }finally{await Promise.all(clients.map(c=>c.chrome.stop()));if(web)await web.stop();rmSync(root,{recursive:true,force:true});}
});
