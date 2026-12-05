// V119 independent confirmed deletion/rebuild: reused exact U2a browser helper, actual legal HTTP setup and real browser confirmation.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { CREATE_FORM_READY_EXPRESSION } from "./helpers/browser-readiness.mjs";

const WEB_ROOT=resolve(dirname(fileURLToPath(import.meta.url)),"..");
const CAPTURE=process.env.U2_CAPTURE_DIR?resolve(process.env.U2_CAPTURE_DIR):null;
const pause=ms=>new Promise(ok=>setTimeout(ok,ms));
async function startWeb(dir,mode="solo"){
 const child=spawn(process.execPath,["src/server.mjs"],{cwd:WEB_ROOT,env:{...process.env,GAME_MODE:mode,HOST:"127.0.0.1",PORT:"0",DATA_DIR:dir,GAME_TIMEZONE:"Asia/Taipei"}});
 let output="",stdout="";child.stdout.on("data",x=>{stdout+=x;output+=x;});child.stderr.on("data",x=>output+=x);
 for(let i=0;i<100;i++){
  if(child.exitCode!==null)break;
  const url=stdout.match(/^TOWN Web \[(?:solo|multi)\] (http:\/\/127\.0\.0\.1:[1-9]\d*)\r?\n/m)?.[1];
  if(url){try{if((await fetch(url+"/api/state",{signal:AbortSignal.timeout(350)})).ok)return {url,async stop(){if(child.exitCode!==null)return;const done=new Promise(ok=>child.once("exit",ok));child.kill();await Promise.race([done,pause(1500)]);}};}catch{}}
  await pause(100);
 }
 child.kill();throw Error("server startup failed: "+output);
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

const stats=Object.fromEntries(["kokugo","suugaku","rika","syakai","eigo","ongaku","bijutu","looks","tairyoku","kenkou","speed","power","wanryoku","kyakuryoku","love","unique","etti"].map(k=>[k,20]));
const name="V119重建居民";
const tables=["characters","houses","house_events","room_settings","room_posts","bank_accounts","bank_ledger","inventory_items","character_coupons","character_events","legacy_item_use_history","legacy_inventory_items"];
async function api(web,route,body){const response=await fetch(web.url+"/api/"+route,{method:body===undefined?"GET":"POST",headers:body===undefined?{}:{"Content-Type":"application/json"},body:body===undefined?undefined:JSON.stringify(body)});return {status:response.status,result:await response.json()};}
async function ok(web,route,body){const x=await api(web,route,body);assert.equal(x.status,200,JSON.stringify(x.result));return x.result;}
function inspect(dir,fn=null){
 const db=new DatabaseSync(join(dir,"solo.sqlite"),{readOnly:!fn});
 try{if(fn)return fn(db);assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);return {counts:Object.fromEntries(tables.map(t=>[t,db.prepare("SELECT COUNT(*) AS n FROM "+t).get().n])),maps:db.prepare("SELECT town_id,tiles_json FROM town_maps ORDER BY town_id").all().map(row=>({...row})),offset:db.prepare("SELECT offset_ms FROM solo_clock WHERE id=1").get().offset_ms};}finally{db.close();}
}
async function confirm(cdp,accept){
 const opening=cdp.waitForEvent("Page.javascriptDialogOpening");const submitted=click(cdp,"#solo-delete-submit");
 const dialog=await Promise.race([opening,submitted.then(()=>opening)]);assert.equal(dialog.type,"confirm");assert.match(dialog.message,/確定永久刪除「V119重建居民」/);
 const closing=cdp.waitForEvent("Page.javascriptDialogClosed");const [,closed]=await Promise.all([cdp.send("Page.handleJavaScriptDialog",{accept}),closing]);await submitted;assert.equal(closed.result,accept);
}
test("V119 real mobile confirmation deletes actual house/room/bank history, preserves map/time, restarts and recreates",{timeout:180000},async()=>{
 const root=mkdtempSync(join(tmpdir(),"town-v119-rebuild-")),dir=join(root,"solo");let web=null,chrome=null;
 try{
  web=await startWeb(dir);
  await ok(web,"character",{name,gender:"other",stats});
  await ok(web,"move",{townId:3});
  await ok(web,"map/tile",{row:0,column:0,symbol:"空地"});
  await ok(web,"map/tile",{row:0,column:1,symbol:"銀行"});
  inspect(dir,d=>d.prepare("UPDATE characters SET money=20000000 WHERE name=?").run(name));
  const built=await ok(web,"house/build",{row:0,column:0,image:"house/kamakura.gif",interiorRank:3,payment:"cash"});const houseId=built.houses[0].id;
  await ok(web,"house/room/config",{houseId,slots:[{type:"0",title:"V119留言板"}]});
  await ok(web,"house/room/post",{houseId,slotIndex:0,body:"V119合法留言"});
  await ok(web,"bank",{action:"deposit",amount:2000});
  assert.equal((await ok(web,"solo/time/advance",{preset:"5m"})).gameTimeOffsetMs,300000);
  const before=inspect(dir);for(const t of ["characters","houses","house_events","room_settings","room_posts","bank_accounts","bank_ledger"])assert.ok(before.counts[t]>0,t);assert.equal(before.offset,300000);
  const mapBefore=JSON.parse(before.maps.find(m=>m.town_id===3).tiles_json);assert.equal(mapBefore[0],"webhouse_"+houseId+"=空地");assert.equal(mapBefore[1],"銀行");
  chrome=await openChrome(join(root,"profile"));await chrome.send("Page.enable");await chrome.send("Runtime.enable");await chrome.send("Network.enable");
  const posts=[],responses=[];chrome.onEvent("Network.requestWillBeSent",({request,requestId})=>{if(request?.method==="POST"&&new URL(request.url).pathname==="/api/solo/character/delete")posts.push({requestId,body:JSON.parse(request.postData)});});
  chrome.onEvent("Network.responseReceived",({response,requestId})=>{if(posts.some(p=>p.requestId===requestId))responses.push({requestId,status:response.status});});
  await chrome.send("Emulation.setDeviceMetricsOverride",{width:375,height:812,deviceScaleFactor:1,mobile:true,screenWidth:375,screenHeight:812});
  const nav=await chrome.send("Page.navigate",{url:web.url});assert.ok(!nav.errorText);
  await until(chrome,"document.querySelector('#game')?.hidden===false&&document.querySelectorAll('#town-map button.map-cell').length===192","loaded old resident");await closeResult(chrome);
  await viewport(chrome,375,812);await top(chrome);await click(chrome,"#logout");
  await until(chrome,"document.querySelector('#solo-lobby')?.hidden===false","solo lobby");await closeResult(chrome);await entry(chrome);
  await click(chrome,"#solo-delete-details summary");await type(chrome,"#solo-delete-name",name);await key(chrome,"Tab","Tab",9);assert.equal(await evaluate(chrome,"document.activeElement.id"),"solo-delete-ack");await key(chrome," ","Space",32);
  assert.equal(await evaluate(chrome,"document.querySelector('#solo-delete-form').checkValidity()"),true);await wheelToControl(chrome,"#solo-delete-submit");
  await confirm(chrome,false);assert.deepEqual(posts,[]);assert.deepEqual(inspect(dir),before);assert.equal((await ok(web,"state")).character.name,name);
  await confirm(chrome,true);
  await until(chrome,CREATE_FORM_READY_EXPRESSION,"real confirmed deletion returned to create");await closeResult(chrome);
  assert.equal(posts.length,1);assert.deepEqual(posts[0].body,{characterName:name,confirm:true});assert.deepEqual(responses,[{requestId:posts[0].requestId,status:200}]);
  const after=inspect(dir);for(const t of tables)assert.equal(after.counts[t],0,t);assert.equal(after.offset,before.offset);
  const expectedMaps=before.maps.map(m=>{if(m.town_id!==3)return m;const tiles=JSON.parse(m.tiles_json);tiles[0]="空地";return {...m,tiles_json:JSON.stringify(tiles)};});assert.deepEqual(after.maps,expectedMaps);
  assert.equal((await ok(web,"state")).character,null);
  await chrome.stop();chrome=null;await web.stop();web=null;
  web=await startWeb(dir);assert.deepEqual(inspect(dir),after);assert.equal((await ok(web,"state")).character,null);
  chrome=await openChrome(join(root,"new-profile"));await chrome.send("Page.enable");await chrome.send("Runtime.enable");await chrome.send("Emulation.setDeviceMetricsOverride",{width:375,height:812,deviceScaleFactor:1,mobile:true,screenWidth:375,screenHeight:812});
  await chrome.send("Page.navigate",{url:web.url});await until(chrome,CREATE_FORM_READY_EXPRESSION,"restarted empty create");await viewport(chrome,375,812);
  await type(chrome,'#create-form [name="name"]',name);await wheelToControl(chrome,"#create-submit",{requireMovement:true});await click(chrome,"#create-submit");
  await until(chrome,"document.querySelector('#game')?.hidden===false&&document.querySelectorAll('#town-map button.map-cell').length===192","same name recreated");await closeResult(chrome);
  const recreated=await ok(web,"state");assert.equal(recreated.character.name,name);assert.equal(recreated.houses.length,0);assert.equal(recreated.bankLedger.length,0);assert.equal(recreated.gameTimeOffsetMs,300000);
  const moved=await ok(web,"move",{townId:3});assert.equal(moved.map.cells[0].category,"lot");assert.equal(moved.map.cells[1].label,"銀行");
  const final=inspect(dir);assert.deepEqual(final.maps,expectedMaps);assert.equal(final.offset,300000);assert.equal(final.counts.characters,1);for(const t of ["houses","house_events","room_settings","room_posts","bank_ledger","legacy_inventory_items"])assert.equal(final.counts[t],0,t);
  console.log("V119_REBUILD "+JSON.stringify({beforeCounts:before.counts,afterCounts:after.counts,finalCounts:final.counts,houseId,restoredPlot:"空地",retainedTile:"銀行",offset:final.offset,actualConfirmCancelNoPost:true,actualConfirmAcceptOnePost:true,actualHTTP:true,actualMobileChrome:true,actualRestart:true,sameNameRecreate:true,controlledInitialCash:true,noItemOrHistoryInjection:true,human:false}));
 }finally{if(chrome)await chrome.stop();if(web)await web.stop();rmSync(root,{recursive:true,force:true});}
});
