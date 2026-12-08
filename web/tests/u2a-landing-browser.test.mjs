// U2a targeted real Chrome harness; based on U1 startup/hit testing, no runtime injection.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { mkdtempSync, rmSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { CREATE_FORM_READY_EXPRESSION } from "./helpers/browser-readiness.mjs";

const WEB_ROOT=resolve(dirname(fileURLToPath(import.meta.url)),"..");
const CAPTURE=process.env.U2_CAPTURE_DIR?resolve(process.env.U2_CAPTURE_DIR):null;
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
      const pending=new Map(),eventListeners=new Map(),eventWaiters=new Map();
      const onEvent=(method,listener)=>{
        if(!eventListeners.has(method))eventListeners.set(method,new Set());
        const listeners=eventListeners.get(method);listeners.add(listener);
        return ()=>listeners.delete(listener);
      };
      const waitForEvent=method=>new Promise((ok,fail)=>{
        if(ws.readyState!==WebSocket.OPEN){fail(Error("Chrome CDP 未連線："+method));return;}
        if(eventWaiters.has(method)){fail(Error("Chrome CDP 重複等待事件："+method));return;}
        const timer=setTimeout(()=>{eventWaiters.delete(method);fail(Error("Chrome CDP 事件逾時："+method));},15000);
        eventWaiters.set(method,{ok,fail,timer});
      });
      const rejectPending=message=>{
        for(const slot of [...pending.values(),...eventWaiters.values()]){clearTimeout(slot.timer);slot.fail(Error(message));}
        pending.clear();eventWaiters.clear();eventListeners.clear();
      };
      ws.addEventListener("close",()=>rejectPending("Chrome CDP 連線中斷"));
      ws.addEventListener("message",event=>{
        const message=JSON.parse(event.data);
        if(!message.id){
          const method=message.method,params=message.params??{};
          const waiter=eventWaiters.get(method);
          if(waiter){eventWaiters.delete(method);clearTimeout(waiter.timer);waiter.ok(params);}
          for(const listener of eventListeners.get(method)??[])listener(params);
          return;
        }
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
      return {send,onEvent,waitForEvent,async stop(){rejectPending("Chrome 已關閉");ws.close();await stopChromeProcess(child);await pause(500);}};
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


async function type(cdp,selector,value){
  await click(cdp,selector);await cdp.send("Input.insertText",{text:value});
  assert.equal(await evaluate(cdp,"document.querySelector("+JSON.stringify(selector)+").value"),value);
}
// Use real wheel input, not scrollIntoView, to prove a mobile form can be traversed.
async function wheelToControl(cdp,selector,{requireMovement=false}={}){
  const measure=()=>evaluate(cdp,`(()=>{const e=document.querySelector(${JSON.stringify(selector)}),r=e.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2,p=document.elementFromPoint(x,y);return {top:r.top,bottom:r.bottom,height:innerHeight,width:innerWidth,y:scrollY,hit:e===p||e.contains(p)}})()`);
  const initial=await measure();
  if(requireMovement)assert.ok(initial.bottom>initial.height,"應從尚未顯示的表單末端開始："+JSON.stringify(initial));
  let current=initial;
  for(let i=0;i<14;i++){
    if(current.top>=0&&current.bottom<=current.height&&current.hit)break;
    await cdp.send("Input.dispatchMouseEvent",{type:"mouseWheel",x:current.width-12,y:Math.floor(current.height*.75),deltaX:0,deltaY:320});
    await pause(200);current=await measure();
  }
  assert.ok(current.top>=0&&current.bottom<=current.height&&current.hit,"手機捲動後控制項仍不可達："+JSON.stringify(current));
  if(requireMovement)assert.ok(current.y>initial.y,"必須有真實頁面向下捲動");
}
// Prove native wheel delivery to the actual visible preview, not just a DOM scroll.
// Keep both axes independent and collect hit/dispatch/scroll diagnostics on failure.
async function previewMapWheel(cdp,axis){
  const snapshot=()=>evaluate(cdp,`(()=>{
    const e=document.querySelector('#landing .map-scroll'),r=e.getBoundingClientRect();
    const left=Math.max(0,r.left),right=Math.min(innerWidth,r.right);
    const top=Math.max(0,r.top),bottom=Math.min(innerHeight,r.bottom);
    const x=Math.floor((left+right)/2),y=Math.floor((top+bottom)/2);
    const hit=document.elementFromPoint(x,y);
    return {x,y,visible:right>left&&bottom>top,hit:!!hit&&(e===hit||e.contains(hit)),
      hitTag:hit?.tagName,hitId:hit?.id,hitClass:hit?.className,
      left:e.scrollLeft,top:e.scrollTop,w:e.clientWidth,sw:e.scrollWidth,
      h:e.clientHeight,sh:e.scrollHeight,pageX:scrollX,pageY:scrollY};
  })()`);
  // A resized mobile viewport can still have pending compositor/layout updates.
  await evaluate(cdp,"new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))");
  await pause(200);
  const point=await snapshot();
  assert.ok(point.visible&&point.hit&&point.sw>point.w&&point.sh>point.h,
    "preview map wheel target "+JSON.stringify(point));
  await cdp.send("Input.dispatchMouseEvent",{type:"mouseMoved",x:point.x,y:point.y});
  await pause(200);
  const before=await snapshot();
  assert.ok(before.visible&&before.hit&&before.x===point.x&&before.y===point.y,
    "preview map wheel target changed "+JSON.stringify({point,before}));
  await evaluate(cdp,`(()=>{
    window.__u2PreviewWheel=null;
    document.addEventListener('wheel',e=>{
      const map=document.querySelector('#landing .map-scroll');
      window.__u2PreviewWheel={trusted:e.isTrusted,inside:map===e.target||map.contains(e.target),
        dx:e.deltaX,dy:e.deltaY,target:e.target?.tagName,id:e.target?.id};
    },{capture:true,passive:true,once:true});
    return true;
  })()`);
  await cdp.send("Input.dispatchMouseEvent",{type:"mouseWheel",x:before.x,y:before.y,
    deltaX:axis==="horizontal"?220:0,deltaY:axis==="vertical"?220:0});
  const property=axis==="horizontal"?"scrollLeft":"scrollTop";
  const initial=axis==="horizontal"?before.left:before.top;
  try{
    await until(cdp,`document.querySelector('#landing .map-scroll').${property}>${initial}&&document.querySelector('#landing .map-scroll').${property}>0`,
      "actual map "+axis+" wheel");
  }catch(error){
    const after=await snapshot(),wheel=await evaluate(cdp,"window.__u2PreviewWheel");
    throw new Error(error.message+" "+JSON.stringify({before,after,wheel}),{cause:error});
  }
  const wheel=await evaluate(cdp,"window.__u2PreviewWheel");
  assert.ok(wheel?.trusted&&wheel.inside&&(axis==="horizontal"?wheel.dx>0&&wheel.dy===0:wheel.dy>0&&wheel.dx===0),
    "trusted wheel must reach preview map "+JSON.stringify(wheel));
}
async function closeResult(cdp){if(await evaluate(cdp,"document.querySelector('#result-dialog').open"))await click(cdp,"#result-dialog-close");}
async function top(cdp){await evaluate(cdp,"window.scrollTo(0,0);true");await pause(200);}
async function capture(cdp,name,manifest){
  if(!CAPTURE)return;
  const {data}=await cdp.send("Page.captureScreenshot",{format:"png",captureBeyondViewport:false});
  const bytes=Buffer.from(data,"base64"),file=name+".png";
  writeFileSync(join(CAPTURE,file),bytes);manifest.push({file,bytes:bytes.length});
}
async function key(cdp,key,code,n){for(const type of ["keyDown","keyUp"])await cdp.send("Input.dispatchKeyEvent",{type,key,code,windowsVirtualKeyCode:n});}
async function preview(cdp,url,id){
  const response=await fetch(url+"/api/town/preview?townId="+id);
  assert.equal(response.status,200);const p=await response.json();
  assert.deepEqual(Object.keys(p).sort(),["map","towns"]);
  assert.deepEqual(Object.keys(p.map).sort(),["background","cells","configured","townId"]);
  assert.equal(p.towns.length,4);assert.equal(p.map.cells.length,192);
  for(const c of p.map.cells)assert.deepEqual(Object.keys(c).sort(),["category","column","image","index","label","row"]);
  await until(cdp,"document.querySelector('#preview-town').value==="+JSON.stringify(String(id))+"&&document.querySelector('#preview-map').style.backgroundImage.includes("+JSON.stringify(p.map.background)+")","public preview "+id);
  const d=await evaluate(cdp,`(()=>{const b=document.querySelector('#preview-map');return {towns:[...document.querySelector('#preview-town').options].map(o=>({id:Number(o.value),name:o.textContent})),cells:[...b.querySelectorAll('.preview-cell')].map(c=>({tag:c.tagName,title:c.title,image:c.querySelector('img')?.getAttribute('src')??null})),axes:[...b.querySelectorAll('.map-axis')].map(e=>e.textContent),text:document.querySelector('#preview-map-status').textContent,buttons:b.querySelectorAll('button,a,input').length}})()`);
  assert.deepEqual(d.towns,p.towns);assert.deepEqual(d.axes,["",...Array.from({length:16},(_,i)=>String(i+1)),..."ABCDEFGHIJKL"]);
  assert.equal(d.cells.length,192);assert.equal(d.buttons,0);
  for(let i=0;i<192;i++){const c=p.map.cells[i];assert.equal(d.cells[i].tag,"SPAN");assert.equal(d.cells[i].title,"ABCDEFGHIJKL"[Math.floor(i/16)]+(i%16+1)+"："+c.label);assert.equal(d.cells[i].image,c.image?"/legacy-assets/"+c.image:null);}
  if(!p.map.configured)assert.match(d.text,/空白街區/);
}
async function entry(cdp){
  await top(cdp);await click(cdp,"#landing-entry-link");
  await until(cdp,"document.activeElement?.id==='landing-actions'&&location.hash==='#landing-actions'","native entry focus");
  const r=await evaluate(cdp,`(()=>{const r=document.querySelector('#landing-actions').getBoundingClientRect();return {top:r.top,bottom:r.bottom,height:innerHeight,y:scrollY}})()`);
  assert.ok(r.top<r.height&&r.bottom>0&&r.y>0);
}
test("U2a 真 Chrome：四城唯讀預覽、三視埠入口、手機地圖內捲與原生表單實際操作",{timeout:240000},async()=>{
  const root=mkdtempSync(join(tmpdir(),"town-u2a-")),manifest=[];if(CAPTURE)mkdirSync(CAPTURE,{recursive:true});
  let web=null,chrome=null;
  try{
    for(const mode of ["solo","multi"]){
      web=await startWeb(join(root,mode),mode);chrome=await openChrome(join(root,mode+"-profile"));
      const deletePosts=[],loginPosts=[];
      await chrome.send("Page.enable");await chrome.send("Runtime.enable");
      if(mode==="multi"){
        await chrome.send("Network.enable");
        chrome.onEvent("Network.requestWillBeSent",({request,requestId})=>{
          if(request?.method==="POST"&&new URL(request.url).pathname==="/api/login")loginPosts.push(requestId);
        });
      }
      if(mode==="solo"){
        await chrome.send("Network.enable");
        chrome.onEvent("Network.requestWillBeSent",({request,requestId})=>{
          if(request?.method==="POST"&&new URL(request.url).pathname==="/api/solo/character/delete")deletePosts.push(requestId);
        });
      }
      await viewport(chrome,1440,900);
      const nav=await chrome.send("Page.navigate",{url:web.url});assert.ok(!nav.errorText,nav.errorText);
      await until(chrome,"document.querySelector('#landing')?.hidden===false&&document.querySelectorAll('#preview-map .preview-cell').length===192","public landing");
      await preview(chrome,web.url,0);
      if(mode==="multi"){
        await click(chrome,"#preview-town");await key(chrome,"Escape","Escape",27);
        for(let id=1;id<4;id++){assert.equal(await evaluate(chrome,"document.activeElement.id"),"preview-town");await key(chrome,"ArrowDown","ArrowDown",40);await preview(chrome,web.url,id);}
      }
      for(const [w,h] of [[1440,900],[768,1024],[375,812]]){
        await viewport(chrome,w,h);await top(chrome);
        const l=await evaluate(chrome,`(()=>{const a=document.querySelector('#landing-actions').getBoundingClientRect(),m=document.querySelector('.town-home').getBoundingClientRect();return {side:a.left>=m.right-1,below:a.top>=m.bottom-1,controls:[...document.querySelectorAll('#landing-actions input:not([type=checkbox]),#landing-actions select,#landing-actions button[type=submit],#solo-continue')].filter(e=>e.getClientRects().length).map(e=>e.getBoundingClientRect().height)}})()`);
        assert.equal(w===1440?l.side:l.below,true);assert.ok(l.controls.length>0&&l.controls.every(h=>h>=44));await capture(chrome,mode+"-landing-"+w,manifest);
      }
      await previewMapWheel(chrome,"horizontal");
      await previewMapWheel(chrome,"vertical");
      await entry(chrome);await capture(chrome,mode+"-entry-375",manifest);
      if(mode==="multi"){
        await until(chrome,"document.querySelector('#auth').dataset.authTabs==='true'","auth tabs enhanced");
        const tabState=()=>evaluate(chrome,`[...document.querySelectorAll('#auth [role=tab]')].map(t=>{const p=document.getElementById(t.getAttribute('aria-controls'));return [t.getAttribute('aria-selected'),t.tabIndex,p.hidden,p.getAttribute('role'),p.getAttribute('aria-labelledby'),p.getClientRects().length>0]})`);
        const loginTabs=[["true",0,false,"tabpanel","landing-login-link",true],["false",-1,true,"tabpanel","landing-register-link",false]];
        const registerTabs=[["false",-1,true,"tabpanel","landing-login-link",false],["true",0,false,"tabpanel","landing-register-link",true]];
        assert.deepEqual(await tabState(),loginTabs);
        assert.equal(await evaluate(chrome,"document.querySelector('.landing-auth-nav').getAttribute('role')"),"tablist");
        const forms=await evaluate(chrome,`["login-form","register-form"].map(id=>{const f=document.getElementById(id);return [f.checkValidity(),f.querySelector('[type=password]').autocomplete,f.querySelector('[name=username]').autocomplete]})`);
        assert.deepEqual(forms,[[false,"current-password","username"],[false,"new-password","username"]]);
        for(const [link,target] of [["#landing-login-link","login-form"],["#landing-register-link","register-form"]]){
          await click(chrome,link);
          await until(chrome,"document.activeElement?.id==="+JSON.stringify(target)+"&&location.hash==="+JSON.stringify("#"+target),"native auth entry "+target);
          const formBox=await evaluate(chrome,`(()=>{const r=document.getElementById(${JSON.stringify(target)}).getBoundingClientRect();return {top:r.top,bottom:r.bottom,height:innerHeight}})()`);
          assert.ok(formBox.top<formBox.height&&formBox.bottom>0);
          assert.deepEqual(await tabState(),target==="login-form"?loginTabs:registerTabs);
          await capture(chrome,"multi-"+target+"-375",manifest);
        }
        await click(chrome,"#landing-login-link");
        await type(chrome,'#login-form [name="username"]',"wrong-account");
        await type(chrome,'#login-form [name="password"]',"wrong-password");
        await click(chrome,'#login-form button[type="submit"]');
        await until(chrome,`(()=>{const note=document.querySelector('#landing-login-panel .operation-feedback[role=alert]'),dialog=document.querySelector('#result-dialog');return Boolean(note?.textContent.includes('帳號或密碼錯誤')||(dialog.open&&document.querySelector('#result-dialog-message').textContent.includes('帳號或密碼錯誤')))})()`,"actual rejected login");
        assert.deepEqual(await tabState(),loginTabs);
        assert.equal(await evaluate(chrome,"(async()=>!(await(await fetch('/api/state')).json()).user)()"),true);
        await closeResult(chrome);
        await click(chrome,"#landing-register-link");
        await until(chrome,"document.activeElement.id==='register-form'","native register fragment focus");
        await chrome.send("Input.dispatchKeyEvent",{type:"keyDown",key:"Tab",code:"Tab",windowsVirtualKeyCode:9,modifiers:8});
        await chrome.send("Input.dispatchKeyEvent",{type:"keyUp",key:"Tab",code:"Tab",windowsVirtualKeyCode:9,modifiers:8});
        assert.equal(await evaluate(chrome,"document.activeElement.id"),"landing-register-link");
        await key(chrome,"ArrowLeft","ArrowLeft",37);
        assert.deepEqual(await tabState(),loginTabs);
        assert.equal(await evaluate(chrome,"document.activeElement.id"),"landing-login-link");
        assert.equal(await evaluate(chrome,"document.querySelector('#login-form [name=username]').value"),"wrong-account");
        await key(chrome,"ArrowRight","ArrowRight",39);
        assert.deepEqual(await tabState(),registerTabs);
        await key(chrome,"Home","Home",36);
        assert.deepEqual(await tabState(),loginTabs);
        await key(chrome,"End","End",35);
        assert.deepEqual(await tabState(),registerTabs);
        await key(chrome,"Tab","Tab",9);
        assert.equal(await evaluate(chrome,"document.activeElement.form?.id+' '+document.activeElement.name"),"register-form username");
        await type(chrome,'#register-form [name="username"]',"u2landing");await type(chrome,'#register-form [name="password"]',"u2-test-password");await click(chrome,'#register-form button[type="submit"]');
      }
      await until(chrome,CREATE_FORM_READY_EXPRESSION,"native create");await closeResult(chrome);
      await type(chrome,'#create-form [name="name"]',mode==="solo"?"U2單機居民":"U2多人居民");await capture(chrome,mode+"-create-375",manifest);
      const formValues=()=>evaluate(chrome,`[...document.querySelectorAll('#create-form input,#create-form select')].map(e=>[e.name,e.value])`);
      const beforeWheel=await formValues();
      await wheelToControl(chrome,"#create-submit",{requireMovement:true});
      assert.deepEqual(await formValues(),beforeWheel,"捲動不得改變名稱、性別或能力配點");
      assert.equal(await evaluate(chrome,"document.querySelector('#create-form').checkValidity()"),true);
      await capture(chrome,mode+"-create-end-375",manifest);await click(chrome,"#create-submit");
      await until(chrome,"document.querySelector('#game')?.hidden===false&&document.querySelectorAll('#town-map button.map-cell').length===192","actual create");await closeResult(chrome);
      await top(chrome);await click(chrome,"#logout");
      if(mode==="solo"){
        await until(chrome,"document.querySelector('#solo-lobby')?.hidden===false","solo lobby");await closeResult(chrome);await entry(chrome);
        await click(chrome,"#solo-delete-details summary");assert.equal(await evaluate(chrome,"document.querySelector('#solo-delete-form').checkValidity()"),false);await capture(chrome,"solo-delete-confirm-375",manifest);
        const targetSize=await evaluate(chrome,`(()=>{const l=document.querySelector('.solo-delete-confirm').getBoundingClientRect(),c=document.querySelector('#solo-delete-ack').getBoundingClientRect();return {labelHeight:l.height,checkboxWidth:c.width,checkboxHeight:c.height}})()`);
        assert.ok(targetSize.labelHeight>=44&&targetSize.checkboxWidth>=20&&targetSize.checkboxHeight>=20,JSON.stringify(targetSize));
        await type(chrome,"#solo-delete-name","U2單機居民");
        await key(chrome,"Tab","Tab",9);
        assert.equal(await evaluate(chrome,"document.activeElement.id"),"solo-delete-ack");
        await key(chrome," ","Space",32);
        assert.equal(await evaluate(chrome,"document.querySelector('#solo-delete-ack').checked"),true);
        assert.equal(await evaluate(chrome,"document.querySelector('#solo-delete-form').checkValidity()"),true);
        await wheelToControl(chrome,"#solo-delete-submit");
        await capture(chrome,"solo-delete-valid-end-375",manifest);
        // Native dialog can suspend the mouse-release command: listen before clicking,
        // cancel the actual browser confirmation, then await the original click.
        const opening=chrome.waitForEvent("Page.javascriptDialogOpening");
        const submitted=click(chrome,"#solo-delete-submit");
        const dialog=await Promise.race([opening,submitted.then(()=>opening)]);
        const closing=chrome.waitForEvent("Page.javascriptDialogClosed");
        const [,closed]=await Promise.all([chrome.send("Page.handleJavaScriptDialog",{accept:false}),closing]);
        await submitted;
        assert.equal(dialog.type,"confirm");assert.match(dialog.message,/確定永久刪除「U2單機居民」/);
        assert.equal(closed.result,false);
        assert.deepEqual(deletePosts,[],"取消確認不可送出刪除 POST");
        assert.equal(await evaluate(chrome,"document.querySelector('#solo-lobby').hidden"),false);
        assert.equal(await evaluate(chrome,"document.querySelector('#solo-character-name').textContent"),"U2單機居民");
        await capture(chrome,"solo-delete-cancelled-375",manifest);
        await click(chrome,"#solo-delete-details summary");await click(chrome,"#solo-continue");
      }else{
        await until(chrome,"document.querySelector('#auth')?.hidden===false&&document.querySelector('#landing-login-link')?.getAttribute('aria-selected')==='true'&&!document.querySelector('#landing-login-panel').hidden&&document.querySelector('#landing-register-panel').hidden","multi logout resets to login");await closeResult(chrome);await entry(chrome);
        // Select-all before retyping the previously rejected login fields.
        for(const selector of ['#login-form [name="username"]','#login-form [name="password"]']){
          const value=selector.includes("username")?"u2landing":"u2-test-password";
          await click(chrome,selector);
          await chrome.send("Input.dispatchKeyEvent",{type:"keyDown",key:"a",code:"KeyA",windowsVirtualKeyCode:65,modifiers:2});
          await chrome.send("Input.dispatchKeyEvent",{type:"keyUp",key:"a",code:"KeyA",windowsVirtualKeyCode:65,modifiers:2});
          await chrome.send("Input.insertText",{text:value});
          assert.equal(await evaluate(chrome,"document.querySelector("+JSON.stringify(selector)+").value"),value);
        }
        // Reproduce V120: an actual rejection, then a corrected focused
        // password and one real pointer activation at the same coordinates.
        const password='#login-form [name="password"]';
        const retypePassword=async value=>{
          await click(chrome,password);
          for(const type of ["keyDown","keyUp"])await chrome.send("Input.dispatchKeyEvent",{type,key:"a",code:"KeyA",windowsVirtualKeyCode:65,modifiers:2});
          await chrome.send("Input.insertText",{text:value});
          assert.equal(await evaluate(chrome,"document.querySelector('#login-form [name=password]').value"),value);
        };
        await retypePassword("wrong-password-again");
        await click(chrome,'#login-form button[type="submit"]');
        await until(chrome,"document.querySelector('#landing-login-panel .operation-feedback[role=alert]')?.textContent.includes('帳號或密碼錯誤')","actual second rejection");
        assert.equal(await evaluate(chrome,"(async()=>!(await(await fetch('/api/state')).json()).user)()"),true);
        await retypePassword("u2-test-password");
        assert.equal(await evaluate(chrome,"document.activeElement.name"),"password");
        assert.equal(await evaluate(chrome,"!!document.querySelector('#landing-login-panel .operation-feedback[role=alert]')"),true);
        await capture(chrome,"multi-login-retry-375",manifest);
        await evaluate(chrome,`(()=>{window.__uLoginGesture=[];for(const type of ['pointerdown','pointerup','click','submit'])document.addEventListener(type,e=>{
          const button=e.target.closest?.('#login-form button[type=submit]');
          if(button||e.target.id==='login-form')window.__uLoginGesture.push({type:e.type,trusted:e.isTrusted,button:!!button});
        },{capture:true});return true;})()`);
        const loginBefore=loginPosts.length;
        await click(chrome,'#login-form button[type="submit"]');
        await until(chrome,"document.querySelector('#game')?.hidden===false","single corrected login activation");
        assert.equal(loginPosts.length,loginBefore+1,"exactly one real corrected login POST");
        const gesture=await evaluate(chrome,"window.__uLoginGesture");
        assert.deepEqual(gesture.map(x=>[x.type,x.trusted,x.button]),[["pointerdown",true,true],["pointerup",true,true],["click",true,true],["submit",true,false]]);
        assert.equal(await evaluate(chrome,"(async()=>{const s=await(await fetch('/api/state')).json();return s.user?.username})()"),"u2landing");
        console.log("U_LOGIN_RETRY "+JSON.stringify({width:375,oneRealPost:true,trustedGesture:gesture,human:false}));
      }
      await until(chrome,"document.querySelector('#game')?.hidden===false","actual continue/login");await closeResult(chrome);
      const name=await evaluate(chrome,"(async()=>{const s=await(await fetch('/api/state')).json();return s.character?.name})()");
      assert.equal(name,mode==="solo"?"U2單機居民":"U2多人居民");
      if(mode==="solo")assert.deepEqual(deletePosts,[],"取消後續玩仍不可送出刪除 POST");
      await chrome.stop();chrome=null;await web.stop();web=null;
    }
    console.log("U2A_LANDING "+JSON.stringify({towns:4,cells:192,axes:29,widths:[1440,768,375],actualCreate:true,actualMultiLogin:true,actualSoloContinue:true,mobileScroll:true,mobileVerticalWheel:true,nativeAuthNavigation:true,deleteConfirmationRetained:true,mobileFullCreateWheel:true,nativeDeleteCancel:true,noDeletePost:true,deleteKeyboardFocus:true,authSinglePanel:true,authKeyboardTabs:true,authRejectedLogin:true,authLogoutReset:true,human:false,screenshots:manifest}));
  }finally{if(CAPTURE)writeFileSync(join(CAPTURE,"manifest.json"),JSON.stringify({human:false,screenshots:manifest},null,2));if(chrome)await chrome.stop();if(web)await web.stop();rmSync(root,{recursive:true,force:true});}
});
