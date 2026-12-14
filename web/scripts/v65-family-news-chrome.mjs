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
  if(!existingDirectory)writeFileSync(join(directory,"v65-clock"),String(Date.UTC(2026,11,1,4)));
  const child = spawn(process.execPath, ["--import","data:text/javascript,"+encodeURIComponent("import {readFileSync} from 'node:fs'; Date.now=()=>Number(readFileSync(process.env.DATA_DIR+'/v65-clock','utf8')); Math.random=()=>0.5;"),"src/server.mjs"], {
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
const clock=(srv,t)=>writeFileSync(join(srv.directory,"v65-clock"),String(t));
async function actors(srv){
 const out=[];for(const i of [1,2,3]){
  const a=await api(srv.url,"register",{username:"v65_actor_"+i,password:"v65-password-"+i});assert.equal(a.status,200);
  assert.equal((await api(srv.url,"character",{name:"新聞居民"+i,gender:i===2?"female":"male",stats:defaultStats()},a.cookie)).status,200);out.push(a);
 }return out;
}
function inspect(dir,sql,write=false){
 const db=new DatabaseSync(join(dir,"multi.sqlite"),{readOnly:!write});try{assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);return sql(db);}finally{db.close();}
}

import {recordFamilyMailInTransaction} from "../src/private-mail.mjs";
const original=source("kekkon.cgi"), ini=source("town_ini.cgi");
assert.match(ini,/\$news_kensuu\s*=\s*'100'/);
for(const literal of ['&news_kiroku("恋人","$nameさんと$aite_nameさんが恋人になりました。");','&news_kiroku("結婚","$nameさんと$aite_nameさんが結婚しました。");','&news_kiroku("別れ","$cn_name1さんと$cn_name2さんが別れました。");','&news_kiroku("$syutu","$news_messe");','&news_kiroku("就職","$kodziritu_oya1さんと$kodziritu_oya2さんの子供「$kod_name」さんが自立して$job_nameになりました。");']) assert.ok(original.includes(literal),literal);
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




test("V65 real Chrome marriage naming independence breakup and third-town news, literal text, account switch and restart",{timeout:180000},async()=>{
 let srv=await start("multi"),dir=srv.directory,chrome=null;
 try{
 const [a,b,c]=await actors(srv),call=(who,path,data)=>api(srv.url,path,data,who.cookie),family=(who,data)=>call(who,"family/action",data);
 inspect(dir,d=>{d.prepare("UPDATE characters SET stats_json=?,money=1000000").run(JSON.stringify({...defaultStats(),love:200}));d.prepare("UPDATE characters SET town_id=3 WHERE user_id=3").run();const tiles=Array(192).fill("空地");tiles[0]="役場";storeTownMap(d,0,{tiles},"web-edited");storeTownMap(d,3,{tiles},"web-edited");},true);
 for(const [i,who] of [a,b,c].entries())assert.equal((await family(who,{action:"register",input:{comment:"新聞"+i},requestId:"v65_profile_"+i})).status,200);
 const invited=await family(a,{action:"invite",kind:"lover",target:2,message:"邀請",requestId:"v65_lover_invite"});assert.equal(invited.status,200);
 const accepted=await family(b,{action:"accept",inviteId:invited.result.familyResult.inviteId,message:"同意",requestId:"v65_lover_accept"});assert.equal(accepted.status,200);const relationId=accepted.result.familyResult.relationId;
 const m=Math.max(rules.marriageEach,Math.ceil(rules.marriageTotal/5));
 inspect(dir,d=>d.prepare("UPDATE family_relations SET memories_json=? WHERE id=?").run(JSON.stringify(Array(5).fill(m)),relationId),true);
 chrome=await openChrome(join(dir,"chrome"));await chrome.send("Page.enable");await chrome.send("Runtime.enable");await chrome.send("Network.enable");await viewport(chrome,1440,900);
 const cookie=a.cookie,sep=cookie.indexOf("=");assert.equal((await chrome.send("Network.setCookie",{name:cookie.slice(0,sep),value:cookie.slice(sep+1),url:srv.url})).success,true);await chrome.send("Page.navigate",{url:srv.url});
 const ready=async name=>{await until(chrome,"document.querySelector('#game')?.hidden===false&&document.querySelector('#character-name')?.textContent==="+JSON.stringify(name),"登入"+name);await evaluate(chrome,"window.confirm=()=>true");};
 await ready("新聞居民1");
 const has=selector=>"Boolean(document.querySelector("+JSON.stringify(selector)+"))";
 const btn=title=>'[data-family-button='+JSON.stringify(title)+']',sec=title=>'[data-family-section='+JSON.stringify(title)+']',inp=title=>'[data-family-input='+JSON.stringify(title)+']';
 const openFamily=async()=>{await click(chrome,"#home-family");await until(chrome,"document.querySelector('#family-status')?.textContent==='已讀取媒合所。'&&"+has(btn("登錄／更新")),"媒合已讀取");};
 const openMail=async()=>{await click(chrome,"#facility-tab-mail");};
 const switchTo=async(i)=>{await click(chrome,"#logout");await until(chrome,"document.querySelector('#auth')?.hidden===false&&document.querySelector('#auth')?.getBoundingClientRect().height>0","登出");assert.equal(await evaluate(chrome,"document.querySelector('#family-content').childElementCount"),0);assert.equal(await evaluate(chrome,"document.querySelector('#town-news-list').childElementCount"),0);await fill(chrome,'#login-form [name="username"]',"v65_actor_"+i);await fill(chrome,'#login-form [name="password"]',"v65-password-"+i);await click(chrome,"#login-form button[type=submit]");await ready("新聞居民"+i);};
 const news=()=>inspect(dir,d=>d.prepare("SELECT * FROM town_news ORDER BY id DESC").all());
 const expectNews=async (category,expected,n)=>{await openMail();await click(chrome,"#town-news-refresh");await until(chrome,"document.querySelectorAll('#town-news-list p').length==="+n+"&&document.querySelector('#town-news-list p')?.textContent.includes("+JSON.stringify(expected)+")","新聞 "+category);
 const actual=await evaluate(chrome,"({rows:[...document.querySelectorAll('#town-news-list p')].map(e=>e.textContent),injected:document.querySelectorAll('#town-news-list em,#town-news-list script,#town-news-list img').length})");assert.equal(actual.injected,0);assert.ok(actual.rows[0].endsWith(expected));assert.equal(news()[0].category,category);assert.equal(news().length,n);return actual.rows;};
 await openFamily();const rel=sec("新聞居民2（戀人）");await until(chrome,has(rel+" "+btn("寄出求婚")),"原版回憶可求婚");
 await fill(chrome,rel+" "+inp("求婚內容"),"真實求婚");await click(chrome,rel+" "+btn("寄出求婚"));await until(chrome,"document.querySelector('#family-retry')?.hidden===true&&document.querySelector('#result-dialog-message')?.textContent.includes('家庭操作完成')","求婚已送出");assert.equal(news().length,1);
 await switchTo(2);await viewport(chrome,768,900);await openMail();await until(chrome,has("#mail-messages "+btn("接受")),"婚姻通知");await fill(chrome,"#mail-messages "+inp("回覆"),"同意婚姻");await click(chrome,"#mail-messages "+btn("接受"));await until(chrome,"document.querySelector('#family-retry')?.hidden===true&&"+has(sec("新聞居民1（配偶）")),"真接受求婚");
 await expectNews("結婚","新聞居民2 與 新聞居民1 結婚了。",2);
 // Controlled child record and inbox notification, actual name and decline through the UI.
 const childId=inspect(dir,d=>{const now=Math.floor(t0/1000),data={name:"",sex:"m",bornAt:now,lastCareAt:now,lastFedAt:now,height:50,weight:3,stats:Object.fromEntries(Object.keys(defaultStats()).map(k=>[k,0])),total:0,independent:false};const id=Number(d.prepare("INSERT INTO family_children(a_id,b_id,naming_actor,data_json) VALUES(1,2,2,?)").run(JSON.stringify(data)).lastInsertRowid);recordFamilyMailInTransaction(d,{senderId:1,recipientId:2,kind:"naming",subjectId:id,message:"請決定子女的名字。",now:t0,inboxOnly:true});return id;},true);
 await chrome.send("Page.reload");await ready("新聞居民2");await openMail();await until(chrome,has("#mail-messages "+btn("命名")),"命名通知");
 const name="子<em>女</em>";await fill(chrome,"#mail-messages "+inp("子女姓名"),name);
 await evaluate(chrome,"window.v65RealFetch=window.fetch.bind(window)");await loseBattleResponse(chrome,"family/action");await click(chrome,"#mail-messages "+btn("命名"));await until(chrome,"window.hRetry?.lost===true&&document.querySelector('#family-retry')?.disabled===false","命名回應遺失");await openFamily();await click(chrome,"#family-retry");await until(chrome,"document.querySelector('#family-retry')?.hidden===true","命名重送完成");await verifyBattleRetry(chrome);assert.equal(await evaluate(chrome,"window.hRetry.requests[0].childId"),childId);await evaluate(chrome,"window.fetch=window.v65RealFetch");
 const category=rules.randomSex?"男出産":"出産",desc=rules.randomSex?"健康的男孩":"孩子";
 await expectNews(category,"新聞居民2 與 新聞居民1 生下"+desc+"，取名為「"+name+"」。",3);
 inspect(dir,d=>{const row=d.prepare("SELECT data_json FROM family_children WHERE id=?").get(childId),data=JSON.parse(row.data_json);assert.equal(data.name,name);data.bornAt=Math.floor(t0/1000)-19*86400;data.lastFedAt=Math.floor(t0/1000);d.prepare("UPDATE family_children SET data_json=? WHERE id=?").run(JSON.stringify(data),childId);},true);
 await switchTo(3);await viewport(chrome,375,900);const s=await evaluate(chrome,"(async()=>await(await fetch('/api/state')).json())()");assert.equal(s.character.townId,3);
 await expectNews(category,"新聞居民2 與 新聞居民1 生下"+desc+"，取名為「"+name+"」。",3);await openFamily();await click(chrome,btn("子女排行"));await until(chrome,"document.querySelector('#family-ranking')?.textContent.includes("+JSON.stringify(name)+")","子女排行觸發自立");
 const independent=inspect(dir,d=>JSON.parse(d.prepare("SELECT data_json FROM family_children WHERE id=?").get(childId).data_json));assert.equal(independent.independent,true);assert.ok(independent.job);
 const title=s.jobs.find(x=>x.originalName===independent.job)?.name??independent.job;
 await expectNews("就職","新聞居民2 與 新聞居民1 的孩子「"+name+"」已自立，成為"+title+"。",4);
 // Hold a genuine old account response until after logout/login, then prove no stale DOM write.
 await evaluate(chrome,`(()=>{const real=window.fetch.bind(window);window.v65Hold=false;window.fetch=async(input,init)=>{const response=await real(input,init);if(String(input)==="/api/town/news"){window.v65Hold=true;await new Promise(ok=>{window.v65Release=ok;});}return response;};return true;})()`);
 await click(chrome,"#town-news-refresh");await until(chrome,"window.v65Hold===true","舊帳號新聞回應已暫停");await switchTo(1);await evaluate(chrome,"window.v65Release();true");await pause(250);assert.equal(await evaluate(chrome,"document.querySelector('#town-news-list').childElementCount"),0);await evaluate(chrome,"window.fetch=window.v65RealFetch");
 await openFamily();await click(chrome,sec("新聞居民2（配偶）")+" "+btn("分手／離婚"));await until(chrome,"document.querySelector('#family-retry')?.hidden===true&&!"+has(sec("新聞居民2（配偶）")),"真離婚完成");
 const last=await expectNews("別れ","新聞居民2 與 新聞居民1 分開了。",5);const saved=news();
 await srv.stop({preserveData:true});srv=await start("multi",null,dir);await chrome.send("Page.navigate",{url:srv.url});await ready("新聞居民1");assert.deepEqual(await expectNews("別れ","新聞居民2 與 新聞居民1 分開了。",5),last);assert.deepEqual(news(),saved);
 console.log("V65_NEWS_CHROME "+JSON.stringify({actualHTTP:true,chrome:true,marriage:true,naming:true,independence:true,breakup:true,thirdTown:true,literalText:true,staleScopeRejected:true,retry:true,restart:true,widths:[1440,768,375],controlledMarriageMemories:true,controlledChild:true,controlledAge:true,human:false}));
 }finally{await chrome?.stop();await srv.stop();}
});
