import test from "node:test";
import assert from "node:assert/strict";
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
function dbRun(dir,fn){const db=new DatabaseSync(join(dir,"solo.sqlite"));try{db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000");return fn(db);}finally{db.close();}}
const tables=["characters","legacy_inventory_items","legacy_item_usage","legacy_mono_order","legacy_inventory_identity","retail_purchases","retail_stock","bank_accounts","bank_tax_state","bank_tax_assessments","bank_ledger","inventory_direct_sales","inventory_direct_sale_forms","sqlite_sequence"];
const snap=dir=>dbRun(dir,db=>Object.fromEntries(tables.map(t=>[t,db.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()])));
const cash=(x,id)=>x.characters.find(c=>c.user_id===id).money;
async function deny(s,path,body,pattern){const r=await req(s,path,body);assert.equal(r.status,400,JSON.stringify(r.data));if(pattern)assert.match(r.data.error,pattern);}
async function purchase(s,dir,tag){
  await ok(s,"character",{name:"出售核證"+tag,gender:"other",stats});
  await ok(s,"map/tile",{row:0,column:0,symbol:"デパ"});
  const day=await ok(s,"state");
  dbRun(dir,db=>{
    const uid=db.prepare("SELECT id FROM users WHERE username='__local_player__'").get().id;
    db.prepare("UPDATE characters SET money=20000000 WHERE user_id=?").run(uid);
    // Fixed original catalog stock, not a fabricated purchase or RNG outcome.
    const chosen=[paper,...catalog.filter(x=>x.sku!==paper.sku)].slice(0,110);
    assert.ok(db.prepare("SELECT day FROM retail_day WHERE id=1").get());
    db.exec("DELETE FROM retail_stock");
    const put=db.prepare("INSERT INTO retail_stock(shop,sku,position,remaining) VALUES(?,?,?,?)");
    for(const shop of ["depart1","depart2"])for(const [i,item] of chosen.entries())put.run(shop,item.sku,i,item.originalStock);
  });
  const bought=await ok(s,"retail/buy",{shop:"depart1",sku:paper.sku,requestId:"v162_buy_"+tag,quantity:1,payment:"cash"});
  const held=dbRun(dir,db=>db.prepare("SELECT * FROM legacy_inventory_items WHERE source_line=?").get(bought.retailResult.sourceLine));
  assert.ok(held);assert.equal(held.original_name,paper.name);assert.equal(held.original_id,"__web_retail__");
  const f=JSON.parse(held.raw_fields_json);assert.equal(f.length,33);assert.ok(Number(f[31])>0);
  return {held,f,day};
}
test("V162 ordinary positive real HTTP retail purchase, quote, atomic rollback and restart replay",{timeout:120000},async()=>{
 const dir=mkdtempSync(join(tmpdir(),"town-v162-positive-"));let s;
 try{
  s=await start("solo",dir);
  const {held,f}=await purchase(s,dir,"positive");
  const args={itemId:held.id,sourceLine:held.source_line,name:held.original_name,category:held.category,requestId:"v162_sale_positive"};
  const early=snap(dir);assert.deepEqual((await ok(s,sale)).items,[]);
  await deny(s,sale,args,/form-blocked|waiting/);assert.deepEqual(snap(dir),early);
  const clock=await ok(s,"solo/time/advance",{preset:"5m"});assert.equal(clock.gameTimeOffsetMs,300000);
  const amount=Number(f[31])*held.durability;assert.ok(Number.isSafeInteger(amount)&&amount>0);
  const before=snap(dir);
  assert.deepEqual((await ok(s,sale)).items,[{itemId:held.id,sourceLine:held.source_line,name:held.original_name,category:held.category,amount}]);
  assert.deepEqual((await ok(s,dual)).items,[]);assert.deepEqual(snap(dir),before);
  await deny(s,sale,{...args,amount:0});assert.deepEqual(snap(dir),before);
  dbRun(dir,db=>db.exec("CREATE TRIGGER v162_sale_fault BEFORE INSERT ON inventory_direct_sales BEGIN SELECT RAISE(ABORT,'v162-sale-receipt-fault'); END"));
  await deny(s,sale,args,/v162-sale-receipt-fault/);assert.deepEqual(snap(dir),before);
  dbRun(dir,db=>db.exec("DROP TRIGGER v162_sale_fault"));
  const sold=await ok(s,sale,args);assert.deepEqual(sold.inventoryDirectSaleResult,{itemId:held.id,sourceLine:held.source_line,name:held.original_name,category:held.category,amount,replayed:false});
  const committed=snap(dir);assert.equal(cash(committed,held.user_id),cash(before,held.user_id)+amount);assert.equal(committed.legacy_inventory_items.length,0);assert.equal(committed.legacy_mono_order.length,0);assert.equal(committed.inventory_direct_sales.length,1);assert.equal(committed.inventory_direct_sale_forms.length,0);assert.deepEqual(committed.retail_stock,before.retail_stock);
  await stop(s);s=null;s=await start("solo",dir);
  assert.deepEqual((await ok(s,sale,args)).inventoryDirectSaleResult,{...sold.inventoryDirectSaleResult,replayed:true});
  assert.deepEqual(snap(dir),committed);assert.deepEqual(dbRun(dir,db=>db.prepare("PRAGMA foreign_key_check").all()),[]);
  console.log("V162_POSITIVE "+JSON.stringify({name:held.original_name,amount,lateReceiptRollback:true,paidPurchase:true,stockUnchangedBySale:true,replayAfterRestart:true,controlledStock:true,controlledFunds:true,actualHTTP:true,human:false}));
 }finally{await stop(s);rmSync(dir,{recursive:true,force:true});}
});
test("V162 explicit two-identity real HTTP zero sale at original second boundary",{timeout:120000},async()=>{
 const dir=mkdtempSync(join(tmpdir(),"town-v162-dual-"));let s;
 try{
  s=await start("solo",dir);const {held,f}=await purchase(s,dir,"dual");
  const clock=await ok(s,"solo/time/advance",{preset:"5m"});
  const offset=clock.gameTimeOffsetMs;assert.equal(offset,300000);
  const visible=dbRun(dir,db=>{
    // Same-name duplicate is deliberately controlled, not a repeat-purchase claim.
    const line=held.source_line+100;
    db.prepare("INSERT INTO legacy_inventory_items(user_id,original_id,source_line,category,original_name,effect,durability,durability_unit,purchased_at,last_used_at,raw_fields_json) VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(held.user_id,held.original_id,line,held.category,held.original_name,held.effect,held.durability,held.durability_unit,held.purchased_at,held.last_used_at,held.raw_fields_json);
    return db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=? AND source_line=?").get(held.user_id,line);
  });
  const interval=Number(f[23])*60000;assert.ok(Number.isSafeInteger(interval)&&interval>=0);
  const deadline=Math.floor((Date.now()+offset)/1000)*1000+3000;
  dbRun(dir,db=>db.prepare("INSERT INTO legacy_item_usage(user_id,source_line,remaining,last_used_at_ms) VALUES(?,?,0,?)").run(held.user_id,held.source_line,deadline-interval));
  const args={itemId:visible.id,sourceLine:visible.source_line,name:visible.original_name,category:visible.category,targetItemId:held.id,targetSourceLine:held.source_line,requestId:"v162_sale_dual",confirm:true};
  const before=snap(dir);
  const early=await ok(s,dual);assert.ok(Date.now()+offset<deadline,"early boundary witness missed");assert.deepEqual(early.items,[]);
  await deny(s,dual,{...args,confirm:false});assert.deepEqual(snap(dir),before);
  // Trusted server game clock advances naturally; one precommitted boundary,
  // no retries, clock overrides or outcome-dependent world selection.
  await pause(Math.max(0,deadline+30-(Date.now()+offset)));
  const readAt=Date.now()+offset;
  assert.equal(Math.floor(readAt/1000),deadline/1000,"HTTP boundary witness missed before query");
  const q=await ok(s,dual);
  assert.deepEqual(q.items,[{itemId:visible.id,sourceLine:visible.source_line,name:visible.original_name,category:visible.category,targetItemId:held.id,targetSourceLine:held.source_line,amount:0}]);
  assert.deepEqual(snap(dir),before);
  const result=await ok(s,dual,args);
  assert.deepEqual(result.inventoryDirectSaleResult,{itemId:held.id,sourceLine:held.source_line,name:held.original_name,category:held.category,amount:0,replayed:false,form:{itemId:visible.id,sourceLine:visible.source_line}});
  const committed=snap(dir),receipt=committed.inventory_direct_sales[0];assert.equal(Math.floor(receipt.created_at/1000),deadline/1000,"actual trusted receipt second");
  assert.equal(cash(committed,held.user_id),cash(before,held.user_id));assert.deepEqual(committed.legacy_inventory_items.map(x=>x.id),[visible.id]);assert.equal(committed.inventory_direct_sale_forms.length,1);
  assert.equal(committed.inventory_direct_sale_forms[0].form_item_id,visible.id);assert.equal(receipt.item_id,held.id);assert.equal(receipt.amount,0);
  await stop(s);s=null;s=await start("solo",dir);
  assert.deepEqual((await ok(s,dual,args)).inventoryDirectSaleResult,{...result.inventoryDirectSaleResult,replayed:true});
  assert.deepEqual(snap(dir),committed);assert.deepEqual(dbRun(dir,db=>db.prepare("PRAGMA foreign_key_check").all()),[]);
  console.log("V162_DUAL "+JSON.stringify({amount:0,visiblePreserved:true,hiddenRemoved:true,distinctReceipt:true,deadline,readAt,receiptAt:receipt.created_at,replayAfterRestart:true,controlledDuplicate:true,controlledUsage:true,controlledStock:true,actualHTTP:true,human:false}));
 }finally{await stop(s);rmSync(dir,{recursive:true,force:true});}
});

/* V165: original V162 assertions above unchanged. The real Chrome CDP helper
 * below is copied from pinned U1 browser source 28cfcb90d06a70943136c5cbab8a41eeba8700e4, with the
 * POST traffic filter scoped to inventory/open and ordinary sale, not bank.
 * No fake DOM, no forced click, no game RNG/clock injection. */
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


test("V165 ordinary positive true Chrome item panel and native confirmation with real HTTP receipt",{timeout:120000},async()=>{
 const dir=mkdtempSync(join(tmpdir(),"town-v165-chrome-"));let s,cdp;
 try{
  s=await start("solo",dir);const {held,f}=await purchase(s,dir,"chrome");
  const clock=await ok(s,"solo/time/advance",{preset:"5m"});assert.equal(clock.gameTimeOffsetMs,300000);
  const amount=Number(f[31])*held.durability;assert.ok(Number.isSafeInteger(amount)&&amount>0);
  const before=snap(dir);
  cdp=await openChrome(join(dir,"chrome-profile"));
  await cdp.send("Page.enable");await cdp.trackSale();
  await cdp.send("Emulation.setDeviceMetricsOverride",{width:1440,height:900,deviceScaleFactor:1,mobile:false});
  await cdp.send("Page.navigate",{url:s.url});
  await until(cdp,"Boolean(document.querySelector('#game')&&!document.querySelector('#game').hidden&&document.querySelector('#profile-tab-inventory'))","live solo game");
  assert.equal(cdp.saleTraffic().filter(x=>x.path.includes("direct-sale")).length,0);
  await click(cdp,"#profile-tab-inventory");
  await until(cdp,"!document.querySelector('#inventory-panel').hidden","inventory tab");
  if(!await evaluate(cdp,"document.querySelector('#ordinary-sale-panel').open"))
    await click(cdp,"#ordinary-sale-panel > summary");
  assert.equal(await evaluate(cdp,"document.querySelector('#ordinary-sale-panel').open"),true);
  assert.equal(cdp.saleTraffic().filter(x=>x.path.includes("direct-sale")).length,0);
  await click(cdp,"#ordinary-sale-refresh");
  await until(cdp,"document.querySelectorAll('#ordinary-sale-options button').length===1&&!document.querySelector('#ordinary-sale-options button').disabled","one real ordinary sale offer");
  const offer=await evaluate(cdp,"document.querySelector('#ordinary-sale-options').textContent");
  assert.match(offer,/出售/);assert.ok(offer.includes(new Intl.NumberFormat("zh-TW").format(amount)));assert.ok(offer.includes(String(held.source_line)));
  assert.equal(snap(dir).inventory_direct_sales.length,0);
  const confirmation=cdp.expectConfirm("確定出售");
  const [,prompt]=await Promise.all([click(cdp,"#ordinary-sale-options button"),confirmation]);
  assert.ok(prompt.includes(String(amount)));
  await until(cdp,"!document.querySelector('#ordinary-sale-refresh').disabled&&document.querySelectorAll('#ordinary-sale-options button').length===0","confirmed sale returned");
  const traffic=cdp.saleTraffic(),posts=traffic.filter(x=>x.path.includes("direct-sale"));
  assert.equal(posts.length,1);assert.equal(posts[0].path,"/api/inventory/direct-sale");assert.equal(posts[0].status,200);
  assert.deepEqual(Object.keys(posts[0].body).sort(),["category","itemId","name","requestId","sourceLine"]);
  assert.equal(posts[0].body.itemId,held.id);assert.equal(posts[0].body.sourceLine,held.source_line);assert.equal(posts[0].body.name,held.original_name);assert.equal(posts[0].body.category,held.category);assert.ok(posts[0].body.requestId);
  assert.ok(traffic.filter(x=>x.path==="/api/inventory/open").length>=1);
  const after=snap(dir);assert.equal(cash(after,held.user_id),cash(before,held.user_id)+amount);
  assert.equal(after.legacy_inventory_items.length,0);assert.equal(after.legacy_mono_order.length,0);assert.equal(after.inventory_direct_sales.length,1);assert.equal(after.inventory_direct_sales[0].item_id,held.id);assert.equal(after.inventory_direct_sales[0].amount,amount);assert.equal(after.inventory_direct_sale_forms.length,0);assert.deepEqual(after.retail_stock,before.retail_stock);
  assert.deepEqual(dbRun(dir,db=>db.prepare("PRAGMA foreign_key_check").all()),[]);
  console.log("V165_CHROME "+JSON.stringify({actualChrome:true,actualHTTP:true,desktop:1440,nativeConfirm:true,explicitItemOpen:true,receipt:true,positiveAmount:amount,salePosts:posts.length,stockUnchanged:true,controlledStock:true,controlledFunds:true,human:false}));
 }finally{if(cdp)await cdp.stop();await stop(s);rmSync(dir,{recursive:true,force:true});}
});
