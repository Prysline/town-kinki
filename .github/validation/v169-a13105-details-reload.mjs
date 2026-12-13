import test from "node:test";
import assert from "node:assert/strict";
import {createServer,request as httpRequest} from "node:http";
import {spawn,spawnSync} from "node:child_process";
import {once} from "node:events";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
const root=process.env.TOWN_TARGET_WEB;
assert.ok(root);
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const stats=Object.fromEntries("kokugo suugaku rika syakai eigo ongaku bijutu looks tairyoku kenkou speed power wanryoku kyakuryoku love unique etti".split(" ").map(k=>[k,20]));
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



const {pathToFileURL}=await import("node:url");
const {readFileSync}=await import("node:fs");
const {parseLegacyRetailCatalog}=await import(pathToFileURL(join(root,"src/retail.mjs")).href);
const {decodeLegacyText}=await import(pathToFileURL(join(root,"src/engine.mjs")).href);
const catalog=parseLegacyRetailCatalog(decodeLegacyText(readFileSync(join(root,"../dat_dir/syouhin.cgi"))));
const paper=catalog.find(x=>x.name==="油取り紙");
assert.ok(paper);assert.equal(paper.durabilityUnit,"回");
const sale="inventory/direct-sale",dual=sale+"/confirmed-target";
function dbRun(dir,fn){const db=new DatabaseSync(join(dir,"multi.sqlite"));try{db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000");return fn(db);}finally{db.close();}}
const tables=["characters","legacy_inventory_items","legacy_item_usage","legacy_mono_order","legacy_inventory_identity","retail_purchases","retail_stock","bank_accounts","bank_tax_state","bank_tax_assessments","bank_ledger","inventory_direct_sales","inventory_direct_sale_forms","sqlite_sequence"];
const snap=dir=>dbRun(dir,db=>Object.fromEntries(tables.map(t=>[t,db.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()])));
const cash=(x,id)=>x.characters.find(c=>c.user_id===id).money;
async function deny(s,path,body,pattern){const r=await req(s,path,body);assert.equal(r.status,400,JSON.stringify(r.data));if(pattern)assert.match(r.data.error,pattern);}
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
      const saleTraffic=[];
      const salePosts=new Map();
      let trackSale=false;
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
        if(trackSale&&message.method==="Network.requestWillBeSent"){
          const p=message.params,u=new URL(p.request.url);
          if(p.request.method==="POST"&&/^\/api\/inventory\/(?:open|direct-sale)(?:\/|$)/.test(u.pathname)){
            const entry={path:u.pathname,body:JSON.parse(p.request.postData||"{}"),status:null};
            salePosts.set(p.requestId,entry);saleTraffic.push(entry);
          }
        }
        if(trackSale&&message.method==="Network.responseReceived"){
          const entry=salePosts.get(message.params.requestId);
          if(entry)entry.status=message.params.response.status;
        }
        if(trackSale&&message.method==="Network.loadingFailed"){
          const entry=salePosts.get(message.params.requestId);
          if(entry){entry.failure=message.params.errorText;console.log("V168_NETWORK_FAILURE "+JSON.stringify({path:entry.path,error:entry.failure,canceled:message.params.canceled??false}));}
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
        async trackSale(){trackSale=true;await send("Network.enable");},
        saleTraffic(){return structuredClone(saleTraffic);},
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



const {storeTownMap}=await import(pathToFileURL(join(root,"src/town-storage.mjs")).href);
const salePosts=cdp=>cdp.saleTraffic().filter(x=>x.path.includes("direct-sale"));
async function account(s,tag){
 const r=await req(s,"register",{username:"v167sale_"+tag,password:"v167-isolated-"+tag+"-pass"});
 assert.equal(r.status,200);assert.ok(r.cookie);
 const st=await ok(s,"character",{name:"驗證收據"+tag,gender:"other",stats},r.cookie);
 assert.match(st.enterpriseReceiptScope,/^[a-f0-9]{64}$/);return {cookie:r.cookie,scope:st.enterpriseReceiptScope};
}
// The controlled fault occurs only after the real upstream response completed.
// The first sale response is lost, not faked, retried or prevented from committing.
async function proxy(s){
 const receipts=[];let lost=false,proxyError=null,saleRequests=0;
 const reportError=e=>{proxyError=e;console.log("V168_PROXY_ERROR "+e.message);};
 const server=createServer((incoming,outgoing)=>{
  const url=new URL(incoming.url,s.url);
  const isSale=incoming.method==="POST"&&url.pathname==="/api/inventory/direct-sale";
  if(isSale){saleRequests++;console.log("V168_UPSTREAM_REQUEST "+saleRequests);}
   const up=httpRequest(url,{method:incoming.method,headers:{...incoming.headers,"accept-encoding":"identity"}},r=>{
   if(!isSale){outgoing.writeHead(r.statusCode,r.headers);r.pipe(outgoing);return;}
   const chunks=[];r.on("data",x=>chunks.push(x));r.on("end",()=>{
    try{
     const body=Buffer.concat(chunks),json=JSON.parse(body.toString("utf8"));
     receipts.push({status:r.statusCode,result:json.inventoryDirectSaleResult,scope:json.enterpriseReceiptScope});
     console.log("V168_UPSTREAM_RESPONSE "+JSON.stringify({ordinal:receipts.length,status:r.statusCode,hasReceipt:Boolean(json.inventoryDirectSaleResult),replayed:json.inventoryDirectSaleResult?.replayed??null,amount:json.inventoryDirectSaleResult?.amount??null,bytes:body.length}));
     if(!lost){
       lost=true;
       // Deliver real HTTP headers then an incomplete real body. Avoid a pre-header
       // socket close, which can be transparent to a browser transport retry.
       // The complete 200 receipt has already arrived at the proxy; no product stub.
       const headers={...r.headers,"content-length":String(body.length),connection:"close"};
       delete headers["transfer-encoding"];
       assert.ok(body.length>1);
       outgoing.writeHead(r.statusCode,headers);
       outgoing.flushHeaders();
       const partial=body.subarray(0,Math.floor(body.length/2));
       console.log("V168_CONTROLLED_TRUNCATION "+JSON.stringify({fullBytes:body.length,sentBytes:partial.length,status:r.statusCode}));
       outgoing.end(partial);
       return;
     }
     outgoing.writeHead(r.statusCode,r.headers);outgoing.end(body);
    }catch(e){reportError(e);outgoing.destroy();}
   });r.on("error",e=>{reportError(e);outgoing.destroy();});
  });
  up.on("error",e=>{reportError(e);outgoing.destroy();});incoming.pipe(up);
 });
 server.listen(0,"127.0.0.1");await once(server,"listening");
 return {url:"http://127.0.0.1:"+server.address().port,receipts,error:()=>proxyError,requestCount:()=>saleRequests,
   async stop(){server.closeAllConnections();await new Promise(r=>server.close(r));}};
}
async function session(cdp,url,account){
 const [name,value]=account.cookie.split("=");
 assert.ok(name&&value);
 const result=await cdp.send("Network.setCookie",{url,name,value,httpOnly:true,path:"/"});
 assert.equal(result.success,true);
}
async function loaded(cdp,scope){
 for(let i=0;i<100;i++){
  try{
   const valid=await evaluate(cdp,"(async()=>!globalThis.__v167OldDocument&&document.readyState==='complete'&&Boolean(document.querySelector('#game')&&!document.querySelector('#game').hidden&&document.querySelector('#profile-tab-inventory'))&&(await (await fetch('/api/state')).json()).enterpriseReceiptScope==="+JSON.stringify(scope)+")()");
   if(valid)return;
  }catch{}
  await pause(150);
 }
 throw Error("actual authenticated page did not load: "+scope);
}
async function reload(cdp,scope){
 await evaluate(cdp,"globalThis.__v167OldDocument=true");
 await cdp.send("Page.reload",{ignoreCache:true});await loaded(cdp,scope);
}
async function panel(cdp){
 if(await evaluate(cdp,"document.querySelector('#inventory-panel').hidden"))await click(cdp,"#profile-tab-inventory");
 await until(cdp,"!document.querySelector('#inventory-panel').hidden","actual inventory tab");
 if(!await evaluate(cdp,"document.querySelector('#ordinary-sale-panel').open"))await click(cdp,"#ordinary-sale-panel > summary");
 assert.equal(await evaluate(cdp,"document.querySelector('#ordinary-sale-panel').open"),true);
}
const storage=async(cdp,scope)=>evaluate(cdp,"JSON.parse(sessionStorage.getItem("+JSON.stringify("town-ordinary-sale-pending:"+scope)+")??'null')");
const pendingButtons="document.querySelectorAll('#ordinary-sale-options button').length===2&&document.querySelector('#ordinary-sale-options button').textContent.includes('重新確認上次出售')&&!document.querySelector('#ordinary-sale-options button').disabled";
const receiptWitness=(dir,uid)=>dbRun(dir,db=>({
 cash:db.prepare("SELECT money,bank FROM characters WHERE user_id=?").get(uid),
 inventory:db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=? ORDER BY id").all(uid),
 receipts:db.prepare("SELECT * FROM inventory_direct_sales WHERE user_id=? ORDER BY rowid").all(uid),
 forms:db.prepare("SELECT * FROM inventory_direct_sale_forms ORDER BY rowid").all(),
 stock:db.prepare("SELECT * FROM retail_stock ORDER BY rowid").all()
}));
test("V169 A13.105 actual details opening and committed lost response desktop to mobile exact retry",{timeout:210000},async()=>{
 const dir=mkdtempSync(join(tmpdir(),"town-v167-reload-"));let s,p,cdp;
 try{
  s=await start("multi",dir);
  const a=await account(s,"a"),b=await account(s,"b");assert.notEqual(a.scope,b.scope);
  const users=dbRun(dir,db=>db.prepare("SELECT id,username FROM users ORDER BY id").all());
  const uid=users.find(x=>x.username==="v167sale_a").id,bid=users.find(x=>x.username==="v167sale_b").id;
  dbRun(dir,db=>{
   const tiles=Array(192).fill("");tiles[0]="デパ";storeTownMap(db,0,{tiles},"web-edited");
   db.prepare("UPDATE characters SET money=20000000 WHERE user_id=?").run(uid);
  });
  await ok(s,"state",undefined,a.cookie);
  dbRun(dir,db=>{
   const chosen=[paper,...catalog.filter(x=>x.sku!==paper.sku)].slice(0,110);
   assert.ok(db.prepare("SELECT day FROM retail_day WHERE id=1").get());
   db.exec("DELETE FROM retail_stock");const put=db.prepare("INSERT INTO retail_stock(shop,sku,position,remaining) VALUES(?,?,?,?)");
   for(const shop of ["depart1","depart2"])for(const [i,item] of chosen.entries())put.run(shop,item.sku,i,item.originalStock);
  });
  const bought=await ok(s,"retail/buy",{shop:"depart1",sku:paper.sku,requestId:"v167_paid_paper",quantity:1,payment:"cash"},a.cookie);
  const held=dbRun(dir,db=>db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=? AND source_line=?").get(uid,bought.retailResult.sourceLine));
  assert.equal(held.original_name,paper.name);assert.equal(held.original_id,"__web_retail__");
  const amount=Number(JSON.parse(held.raw_fields_json)[31])*held.durability;assert.ok(amount>0);
  assert.deepEqual((await ok(s,sale,undefined,a.cookie)).items,[]);
  p=await proxy(s);cdp=await openChrome(join(dir,"chrome-profile"));
  await cdp.send("Page.enable");await cdp.trackSale();
  await cdp.send("Emulation.setDeviceMetricsOverride",{width:1440,height:900,deviceScaleFactor:1,mobile:false});
  await session(cdp,p.url,a);await cdp.send("Page.navigate",{url:p.url});await loaded(cdp,a.scope);
  if(await evaluate(cdp,"document.querySelector('#inventory-panel').hidden"))await click(cdp,"#profile-tab-inventory");
  await until(cdp,"!document.querySelector('#inventory-panel').hidden","actual inventory tab");
  const detailsWitness=async()=>evaluate(cdp,`(()=>{const d=document.querySelector('#ordinary-sale-panel'),b=document.querySelector('#ordinary-sale-refresh'),i=document.querySelector('#inventory-insurance-management');const r=b.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;const p=document.elementFromPoint(x,y);return {open:d.open,scrollY,rect:r.toJSON(),hit:p?{tag:p.tagName,id:p.id}:null,hitButton:!!p&&(p===b||b.contains(p)),insuranceOpen:i.open,width:innerWidth,visibility:typeof b.checkVisibility==='function'?b.checkVisibility():null}})()`);
  const initial=await detailsWitness();
  console.log("V169_DETAILS_INITIAL "+JSON.stringify(initial));
  assert.equal(initial.open,false,"original ordinary-sale disclosure initially closed");
  await evaluate(cdp,"document.querySelector('#ordinary-sale-refresh').scrollIntoView({behavior:'instant',block:'center',inline:'nearest'})");await pause(300);
  const closed=await detailsWitness();console.log("V169_DETAILS_CLOSED "+JSON.stringify(closed));
  assert.equal(closed.open,false);assert.equal(closed.hitButton,false,"closed disclosure must not be directly hit as a visible button");
  await panel(cdp);
  await evaluate(cdp,"document.querySelector('#ordinary-sale-refresh').scrollIntoView({behavior:'instant',block:'center',inline:'nearest'})");await pause(300);
  const opened=await detailsWitness();console.log("V169_DETAILS_OPEN "+JSON.stringify(opened));
  assert.equal(opened.open,true);assert.equal(opened.hitButton,true,"real summary action exposes the sale refresh button");
  // Real multi time: the actual 60s original sale waiting period, no clock or age fixture.
  await pause(Math.max(0,(held.purchased_at+61)*1000-Date.now()));
  const quote=await ok(s,sale,undefined,a.cookie);assert.deepEqual(quote.items,[{itemId:held.id,sourceLine:held.source_line,name:held.original_name,category:held.category,amount}]);
  const before=receiptWitness(dir,uid),other=receiptWitness(dir,bid);
  await click(cdp,"#ordinary-sale-refresh");
  await until(cdp,"document.querySelectorAll('#ordinary-sale-options button').length===1&&!document.querySelector('#ordinary-sale-options button').disabled","real offer after wait");
  assert.equal(salePosts(cdp).length,0);assert.equal(await storage(cdp,a.scope),null);
  const confirm=cdp.expectConfirm("確定出售");
  await Promise.all([click(cdp,"#ordinary-sale-options button"),confirm]);
  // Independent witnesses are logged even if the UI fails to reach pending state.
  try{await until(cdp,pendingButtons,"lost real response leaves pending retry");}
  finally{
    const ui=await evaluate(cdp,"({status:document.querySelector('#ordinary-sale-status')?.textContent,refreshDisabled:document.querySelector('#ordinary-sale-refresh')?.disabled,buttons:[...document.querySelectorAll('#ordinary-sale-options button')].map(b=>({text:b.textContent,disabled:b.disabled})),visible:!document.querySelector('#inventory-panel')?.hidden})").catch(e=>({error:e.message}));
    const current=receiptWitness(dir,uid);
    console.log("V168_FIRST_WITNESS "+JSON.stringify({upstreamRequests:p.requestCount(),upstreamResponses:p.receipts.map(r=>({status:r.status,hasReceipt:Boolean(r.result),replayed:r.result?.replayed??null,amount:r.result?.amount??null})),proxyError:p.error()?.message??null,traffic:salePosts(cdp),pending:await storage(cdp,a.scope).catch(e=>({error:e.message})),receiptCount:current.receipts.length,moneyDelta:current.cash.money-before.cash.money,ui}));
  }
  assert.equal(p.requestCount(),1,"no automatic upstream sale replay");
  assert.ok(salePosts(cdp)[0]?.failure,"Chrome must witness the incomplete network body");
  assert.equal(p.error(),null);assert.equal(p.receipts.length,1);assert.equal(p.receipts[0].status,200);assert.equal(p.receipts[0].scope,a.scope);
  assert.equal(p.receipts[0].result.replayed,false);assert.equal(p.receipts[0].result.amount,amount);
  const first=salePosts(cdp);assert.equal(first.length,1);assert.equal(first[0].path,"/api/inventory/direct-sale");assert.equal(first[0].body.itemId,held.id);assert.equal(first[0].body.sourceLine,held.source_line);
  const pending=await storage(cdp,a.scope);assert.deepEqual(pending,{route:sale,body:first[0].body});
  const committed=receiptWitness(dir,uid);assert.equal(committed.cash.money,before.cash.money+amount);assert.equal(committed.cash.bank,before.cash.bank);
  assert.equal(committed.inventory.length,0);assert.equal(committed.receipts.length,1);assert.equal(committed.receipts[0].item_id,held.id);assert.equal(committed.receipts[0].amount,amount);assert.deepEqual(committed.stock,before.stock);assert.deepEqual(committed.forms,before.forms);
  assert.deepEqual(receiptWitness(dir,bid),other);
  await reload(cdp,a.scope);await panel(cdp);await until(cdp,pendingButtons,"same account reload restores pending");
  await pause(400);assert.equal(salePosts(cdp).length,1);assert.deepEqual(await storage(cdp,a.scope),pending);
  // Controlled cookie switch, real authenticated B server identity, same browser tab/storage.
  await session(cdp,p.url,b);await reload(cdp,b.scope);await panel(cdp);
  await until(cdp,"!document.querySelector('#ordinary-sale-refresh').disabled&&document.querySelectorAll('#ordinary-sale-options button').length===0","B must not inherit A pending UI");
  assert.equal(await storage(cdp,b.scope),null);assert.deepEqual(await storage(cdp,a.scope),pending);
  assert.equal(salePosts(cdp).length,1);assert.deepEqual(receiptWitness(dir,bid),other);
  await session(cdp,p.url,a);await reload(cdp,a.scope);await panel(cdp);await until(cdp,pendingButtons,"A return restores original pending");
  assert.equal(salePosts(cdp).length,1);assert.deepEqual(await storage(cdp,a.scope),pending);
  await viewport(cdp,375,812);
  console.log("V169_MOBILE "+JSON.stringify(await evaluate(cdp,"({width:innerWidth,client:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth,open:document.querySelector(\"#ordinary-sale-panel\").open})")));
  await until(cdp,pendingButtons,"mobile pending retry remains reachable");
  const retry=cdp.expectConfirm("重新確認上次出售結果");
  await Promise.all([click(cdp,"#ordinary-sale-options button"),retry]);
  await until(cdp,"!document.querySelector('#ordinary-sale-refresh').disabled&&document.querySelectorAll('#ordinary-sale-options button').length===0","receipt confirmation clears pending");
  assert.equal(p.requestCount(),2,"exactly two actual upstream sales including explicit retry");
  assert.equal(p.error(),null);assert.equal(p.receipts.length,2);assert.equal(p.receipts[1].status,200);assert.equal(p.receipts[1].scope,a.scope);
  assert.deepEqual(p.receipts[1].result,{...p.receipts[0].result,replayed:true});
  const posts=salePosts(cdp);assert.equal(posts.length,2);assert.equal(posts[1].status,200);assert.deepEqual(posts[1].body,posts[0].body);
  assert.equal(await storage(cdp,a.scope),null);assert.equal(await storage(cdp,b.scope),null);
  assert.deepEqual(receiptWitness(dir,uid),committed);assert.deepEqual(receiptWitness(dir,bid),other);
  await reload(cdp,a.scope);await panel(cdp);await pause(400);assert.equal(salePosts(cdp).length,2);assert.equal(await storage(cdp,a.scope),null);
  assert.equal(await evaluate(cdp,"document.querySelectorAll('#ordinary-sale-options button').length"),0);
  assert.equal(p.requestCount(),2,"no automatic upstream sale replay after final reload");
  assert.deepEqual(dbRun(dir,db=>db.prepare("PRAGMA foreign_key_check").all()),[]);
  console.log("V167_RELOAD "+JSON.stringify({actualChrome:true,actualHTTP:true,multi:true,accounts:2,widths:[1440,375],actualWaitSeconds:Math.floor(Date.now()/1000)-held.purchased_at,committedLostResponse:true,scopeIsolation:true,controlledCookieSwitch:true,exactReplay:true,automaticSalePosts:0,totalSalePosts:2,receipts:1,amount,clearedStorage:true,controlledStock:true,controlledFunds:true,human:false}));
 }finally{if(cdp)await cdp.stop();if(p)await p.stop();await stop(s);rmSync(dir,{recursive:true,force:true});}
});
