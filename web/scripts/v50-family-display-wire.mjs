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
  const child = spawn(process.execPath, ["--import","data:text/javascript,"+encodeURIComponent("Math.random=()=>0.01;"),"src/server.mjs"], {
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


import {parseProfileOptions} from "../src/social-family-store.mjs";
// Captured A13.17 translation table, frozen for DOM-to-wire regression. Not an independent linguistic audit.
const profileLabels={
 "age": "年齡",
 "address": "居住地",
 "p1": "目前狀態",
 "p2": "自我優點",
 "p3": "住宅所在城鎮",
 "p4": "希望子女數",
 "p5": "理想對象年齡",
 "p6": "希望對象特質"
};
const profileValues={
 "age": {
  "": "",
  "～14歳": "～14歲",
  "15～18歳": "15～18歲",
  "19～22歳": "19～22歲",
  "23～26歳": "23～26歲",
  "27～30歳": "27～30歲",
  "31～34歳": "31～34歲",
  "35～38歳": "35～38歲",
  "39～42歳": "39～42歲",
  "43～46歳": "43～46歲",
  "47～50歳": "47～50歲",
  "51歳～": "51歲～"
 },
 "address": {
  "": "",
  "北海道": "北海道",
  "青森": "青森",
  "岩手": "岩手",
  "宮城": "宮城",
  "秋田": "秋田",
  "山形": "山形",
  "福島": "福島",
  "群馬": "群馬",
  "栃木": "栃木",
  "茨城": "茨城",
  "埼玉": "埼玉",
  "千葉": "千葉",
  "東京": "東京",
  "神奈川": "神奈川",
  "新潟": "新潟",
  "富山": "富山",
  "石川": "石川",
  "福井": "福井",
  "山梨": "山梨",
  "長野": "長野",
  "岐阜": "岐阜",
  "静岡": "靜岡",
  "愛知": "愛知",
  "三重": "三重",
  "滋賀": "滋賀",
  "京都": "京都",
  "大阪": "大阪",
  "兵庫": "兵庫",
  "奈良": "奈良",
  "和歌山": "和歌山",
  "鳥取": "鳥取",
  "島根": "島根",
  "岡山": "岡山",
  "広島": "廣島",
  "山口": "山口",
  "徳島": "德島",
  "香川": "香川",
  "愛媛": "愛媛",
  "高知": "高知",
  "福岡": "福岡",
  "佐賀": "佐賀",
  "長崎": "長崎",
  "熊本": "熊本",
  "大分": "大分",
  "宮崎": "宮崎",
  "鹿児島": "鹿兒島",
  "沖縄": "沖繩",
  "海外": "海外"
 },
 "p1": {
  "": "",
  "結婚を前提に恋人募集中": "以結婚為前提尋找戀人",
  "結婚しているが恋人募集中": "已婚但仍尋找戀人",
  "恋人募集中": "尋找戀人",
  "結婚しています": "已婚",
  "恋人が規定数に達しています": "戀人數已達上限",
  "今は恋人を募集していません": "目前不尋找戀人"
 },
 "p2": {
  "": "",
  "かっこいい": "帥氣",
  "頭がいい": "聰明",
  "背が高い": "身材高挑",
  "ガッシリ体格": "體格健壯",
  "マッチョ": "肌肉發達",
  "優しい": "溫柔",
  "お金持ち": "富有",
  "車が自慢": "以愛車為傲",
  "一人暮らし": "獨居",
  "心意気": "有志氣",
  "素直": "坦率",
  "マメ": "細心",
  "誠実": "誠實",
  "面白い": "有趣",
  "カワイイ": "可愛",
  "キレイ": "漂亮",
  "胸が自慢": "以胸部為傲",
  "脚が自慢": "以雙腿為傲",
  "ナイスバディ": "身材姣好",
  "家庭的": "顧家",
  "スポーツ得意": "擅長運動",
  "歌がうまい": "擅長唱歌",
  "料理が得意": "擅長料理",
  "エッチ": "好色",
  "ダメ人間": "沒用的人"
 },
 "p3": {
  "": "",
  "家を持っていない": "沒有房屋",
  "メインストリート": "主要街道",
  "シーリゾート": "海濱度假區",
  "カントリータウン": "鄉村城鎮",
  "ダウンタウン": "市中心"
 },
 "p4": {
  "": "",
  "子供はいらない": "不想要小孩",
  "1人でいい": "1 人就好",
  "2人くらい": "約 2 人",
  "3人くらい": "約 3 人",
  "4、5人は欲しい": "想要 4、5 人",
  "6人以上": "6 人以上"
 },
 "p5": {
  "": "",
  "年齢は気にしない": "不介意年齡",
  "同じくらいがいい": "年齡相近",
  "年上がいい": "年長",
  "年下がいい": "年輕",
  "すごく年上がいい": "年長許多",
  "すごく年下がいい": "年輕許多"
 },
 "p6": {
  "": "",
  "かっこよさ": "帥氣",
  "頭のよさ": "聰明",
  "背の高さ": "身材高挑",
  "ガッシリ体格": "體格健壯",
  "マッチョ": "肌肉發達",
  "優しさ": "溫柔",
  "裕福度": "富裕程度",
  "一人暮らし": "獨居",
  "心意気": "有志氣",
  "素直さ": "坦率",
  "マメさ": "細心",
  "誠実さ": "誠實",
  "面白さ": "有趣",
  "カワイさ": "可愛",
  "キレイさ": "漂亮",
  "胸の大きさ": "胸部大小",
  "脚のキレイさ": "雙腿漂亮",
  "ナイスバディ": "身材姣好",
  "家庭的": "顧家",
  "スポーツマン": "擅長運動",
  "歌のうまさ": "擅長唱歌",
  "料理の上手さ": "擅長料理",
  "エッチさ": "好色"
 }
};
const dateTitles={
 "テニスをする": "打網球",
 "ゴルフをする": "打高爾夫",
 "卓球をする": "打桌球",
 "プールへ出かける": "去游泳池",
 "自分の部屋へ呼ぶ": "邀請對方到自己的房間",
 "新宿御苑へ行く": "去新宿御苑",
 "谷保天満宮へ行く": "去谷保天滿宮",
 "ラーメンを食べに行く": "吃拉麵",
 "料理を作ってあげる": "為對方做料理",
 "牛丼を食べに行く": "吃牛丼",
 "パスタを食べに行く": "吃義大利麵",
 "つぼ八へ行く": "去 Tsubohachi 居酒屋",
 "バーに出かける": "去酒吧",
 "ゲイバーに出かける": "去同志酒吧",
 "カラオケに行く": "唱卡拉 OK",
 "クラブで遊ぶ": "去夜店",
 "ケーキを食べに行く": "吃蛋糕",
 "焼き肉を食べに行く": "吃燒肉",
 "お寿司を食べに行く": "吃壽司",
 "フランス料理を食べに行く": "吃法國料理",
 "懐石料理を食べに行く": "吃懷石料理",
 "カフェ巡りをする": "走訪咖啡館",
 "お台場で遊ぶ": "去台場遊玩",
 "東京湾クルージングに行く": "東京灣遊船",
 "六本木ヒルズへ行く": "去六本木之丘",
 "中華街で遊ぶ": "去中華街",
 "吉本新喜劇を見に行く": "看吉本新喜劇",
 "オペラを見に行く": "看歌劇",
 "映画を見に行く": "看電影",
 "ショッピングに出かける": "去購物",
 "漫才の稽古をする": "練習漫才",
 "海遊館へ行く": "去海遊館",
 "岡山の美星天文台へ行く": "去岡山美星天文台",
 "キスをする": "接吻",
 "ディズニーランドへ行く": "去迪士尼樂園",
 "ハウステンボスへ行く": "去豪斯登堡",
 "富士急ハイランドへ行く": "去富士急樂園",
 "富士山に登る": "攀登富士山",
 "一緒にお風呂に入る": "一起泡澡",
 "コスプレする": "角色扮演",
 "ラブホテルに行く": "去情侶旅館",
 "拘束プレイをする": "拘束角色扮演",
 "カップル喫茶に行く": "去情侶咖啡館",
 "お医者さんごっこをする": "扮演醫生遊戲",
 "伊豆の温泉へ行く": "去伊豆溫泉",
 "京都へ行く": "去京都",
 "北海道へ行く": "去北海道",
 "ハワイへ行く": "去夏威夷",
 "タヒチに旅行に行く": "大溪地旅行",
 "アメリカに旅行に行く": "美國旅行",
 "イタリアに旅行に行く": "義大利旅行",
 "フランスに旅行に行く": "法國旅行",
 "ギリシャに旅行に行く": "希臘旅行",
 "オーストラリアに旅行に行く": "澳洲旅行",
 "世界一周の旅に出る": "環遊世界"
};
const dateMessages={
 "テニスをしました。": "打了網球。",
 "ゴルフをしました。": "打了高爾夫。",
 "卓球をしました。": "打了桌球。",
 "プールへ出かけました。": "去了游泳池。",
 "自分の部屋へお相手を誘いました。": "邀請對方到自己的房間。",
 "新宿御苑に行きました。": "去了新宿御苑。",
 "谷保天満宮に行きました。": "去了谷保天滿宮。",
 "ラーメンを食べに行きました。": "去吃了拉麵。",
 "料理を作ってあげました。": "為對方做了料理。",
 "牛丼を食べに行きました。": "去吃了牛丼。",
 "パスタを食べに行きました。": "去吃了義大利麵。",
 "つぼ八に飲みに行きました。": "去 Tsubohachi 居酒屋喝了酒。",
 "バーに飲みに行きました。": "去酒吧喝了酒。",
 "ゲイバーに遊びに行きました。": "去同志酒吧遊玩。",
 "カラオケで歌いまくりました。": "在卡拉 OK 唱得很盡興。",
 "クラブで踊りまくりました。": "在夜店跳舞跳得很盡興。",
 "ケーキを食べに行きました。": "去吃了蛋糕。",
 "焼き肉を食べに行きました。": "去吃了燒肉。",
 "お寿司を食べに行きました。": "去吃了壽司。",
 "フランス料理を食べに行きました。": "去吃了法國料理。",
 "懐石料理を食べに行きました。": "去吃了懷石料理。",
 "カフェ巡りをしました。": "走訪了咖啡館。",
 "お台場に出かけました。": "去了台場。",
 "東京湾クルージングに出かけました。": "搭船遊覽了東京灣。",
 "六本木ヒルズに出かけました。": "去了六本木之丘。",
 "中華街に出かけました。": "去了中華街。",
 "吉本新喜劇を見に行きました。": "去看了吉本新喜劇。",
 "オペラを見に行きました。": "去看了歌劇。",
 "映画を見に行きました。": "去看了電影。",
 "二人でショッピングしました。": "兩人一起購物。",
 "漫才の稽古をしました。": "練習了漫才。",
 "海遊館に行きました。": "去了海遊館。",
 "美星天文台へ星を見に行きました。": "去美星天文台看星星。",
 "キスしました。": "接吻了。",
 "ディズニーランドに行きました。": "去了迪士尼樂園。",
 "ハウステンボスに行きました。": "去了豪斯登堡。",
 "富士急ハイランドに行きました。": "去了富士急樂園。",
 "富士山に登りました。": "攀登了富士山。",
 "一緒にお風呂に入りました。": "一起泡了澡。",
 "二人でコスプレして楽しみました。": "兩人一起享受角色扮演。",
 "ラブホテルに行きました。": "去了情侶旅館。",
 "拘束プレイを楽しみました。": "享受了拘束角色扮演。",
 "カップル喫茶に入りました。": "進了情侶咖啡館。",
 "お医者さんごっこをしました。": "玩了扮演醫生遊戲。",
 "伊豆の温泉に行きました。": "去了伊豆溫泉。",
 "京都に行きました。": "去了京都。",
 "北海道に行きました。": "去了北海道。",
 "ハワイに行きました。": "去了夏威夷。",
 "タヒチ旅行に出かけました。": "去大溪地旅行。",
 "アメリカ旅行に出かけました。": "去美國旅行。",
 "イタリア旅行に出かけました。": "去義大利旅行。",
 "フランス旅行に出かけました。": "去法國旅行。",
 "ギリシャ旅行に出かけました。": "去希臘旅行。",
 "オーストラリア旅行に出かけました。": "去澳洲旅行。",
 "世界一周旅行に出かけました。": "去環遊世界。"
};

const source=n=>readFileSync(resolve(root,"../"+n),"utf8");
const raw=source("dat_dir/love.cgi").trim().split(/\r?\n/).slice(1).map(l=>{const v=l.split("<>");assert.equal(v.length,11);return {name:v[0],message:v[1],memories:v.slice(2,7).map(Number),cost:Number(v[7]),hours:Number(v[8]),birth:v[9]==="1"};});
const options=parseProfileOptions(source("town_ini.cgi"),source("kekkon.cgi"));
test("V50 original family 8 profile fields and 55 date rows: real Chrome, real wire, SQLite, invalid localized inputs",{timeout:420000},async()=>{
 let srv=await start("multi"),ch=null;
 const dbCall=(fn,readOnly=false)=>{const d=new DatabaseSync(join(srv.directory,"multi.sqlite"),{readOnly});try{return fn(d);}finally{d.close();}};
 try{
  const accounts=[];for(const i of [1,2]){
   const a=await api(srv.url,"register",{username:"v50_actor_"+i,password:"v50-password-"+i});assert.equal(a.status,200);
   assert.equal((await api(srv.url,"character",{name:"顯示居民"+i,gender:i===2?"female":"male",stats:defaultStats()},a.cookie)).status,200);accounts.push(a);
  }
  const [a,b]=accounts,call=(who,path,data)=>api(srv.url,path,data,who.cookie);
  dbCall(d=>d.prepare("UPDATE characters SET stats_json=?,money=200000000").run(JSON.stringify({...defaultStats(),love:200})));
  const ov=async who=>{const r=await call(who,"family/overview");assert.equal(r.status,200,JSON.stringify(r.result));return r.result;};
  assert.equal(raw.length,55);assert.equal(Object.keys(options).length,8);assert.deepEqual(Object.keys(profileLabels),Object.keys(options));assert.deepEqual((await ov(a)).options,options);assert.deepEqual((await ov(a)).dates,raw);
  const selected={age:"19～22歳",address:"静岡",p1:"恋人募集中",p2:"優しい",p3:"メインストリート",p4:"2人くらい",p5:"同じくらいがいい",p6:"優しさ"};
  assert.equal((await call(b,"family/action",{action:"register",input:{...selected,comment:"原文保留乙"},requestId:"v50_profile_b"})).status,200);
  ch=await openChrome(join(srv.directory,"chrome"));await browserLogin(ch,srv,a.cookie);
  const reg='[data-family-section="本人媒合資料"]',directory='[data-family-section="媒合名冊"]';
  const opts=async selector=>evaluate(ch,`[...document.querySelector(${JSON.stringify(selector)}).options].map(o=>[o.value,o.textContent])`);
  const choose=async(selector,value)=>{const got=await evaluate(ch,`(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)return null;el.value=${JSON.stringify(value)};el.dispatchEvent(new Event('change',{bubbles:true}));return el.value;})()`);assert.equal(got,value);};
  const field=(section,k)=>section+' [data-family-field="'+profileLabels[k]+'"]';
  for(const [k,values] of Object.entries(options)){
   assert.deepEqual(await opts(field(reg,k)),values.map(v=>[v,profileValues[k][v]||"未填寫"]));
   assert.deepEqual(await opts(field(directory,k)),values.map(v=>[v,profileValues[k][v]||"不限"]));
   for(const v of values)assert.doesNotMatch(profileValues[k][v],/[\u3040-\u30ff]/);
   await choose(field(reg,k),selected[k]);
  }
  assert.equal(profileValues.age[selected.age],"19～22歲");assert.equal(profileValues.address[selected.address],"靜岡");
  await evaluate(ch,`(()=>{const real=window.fetch.bind(window);window.v50Actions=[];window.v50Reads=[];window.fetch=async(input,init)=>{const path=String(input);const res=await real(input,init);if(path==="/api/family/action")window.v50Actions.push({request:JSON.parse(init.body),status:res.status,result:await res.clone().json()});if(path.startsWith("/api/family/overview?"))window.v50Reads.push(path);return res;};return true;})()`);
  const rememberDOM=async()=>evaluate(ch,"window.v50Old=document.querySelector('#family-content').firstElementChild;true");
  const refreshed=async()=>until(ch,"window.v50Old&&!window.v50Old.isConnected&&document.querySelector('#family-status')?.textContent==='已讀取媒合所。'","actual family rerender");
  const actions=async()=>evaluate(ch,"window.v50Actions");
  await fill(ch,reg+' [data-family-input="留言"]',"原文保留甲");
  await rememberDOM();await click(ch,reg+' [data-family-button="登錄／更新"]');await refreshed();
  const registered=(await actions()).at(-1);assert.equal(registered.status,200);assert.deepEqual(registered.request.input,{...selected,comment:"原文保留甲"});assert.ok(registered.request.requestId);
  const mine=(await ov(a)).ownProfile;for(const [k,v] of Object.entries(selected))assert.equal(mine[k],v);
  for(const k of Object.keys(options))await choose(field(directory,k),selected[k]);
  await rememberDOM();await click(ch,directory+' [data-family-button="搜尋"]');await refreshed();
  const reads=await evaluate(ch,"window.v50Reads"),params=new URL(reads.at(-1),srv.url).searchParams;
  for(const [k,v] of Object.entries(selected))assert.equal(params.get(k),v);
  assert.match(await evaluate(ch,`document.querySelector(${JSON.stringify(directory)}).textContent`),/顯示居民2/);
  const invalid=await call(a,"family/action",{action:"register",input:{...selected,age:"19～22歲"},requestId:"v50_invalid_profile"});assert.equal(invalid.status,400);assert.equal((await ov(a)).ownProfile.age,selected.age);
  assert.equal((await call(a,"family/overview?p1="+encodeURIComponent("尋找戀人"))).status,400);
  const iv=await call(a,"family/action",{action:"invite",kind:"lover",target:2,message:"確認交往",requestId:"v50_invite"});assert.equal(iv.status,200);
  const ac=await call(b,"family/action",{action:"accept",inviteId:iv.result.familyResult.inviteId,message:"同意",requestId:"v50_accept"});assert.equal(ac.status,200);const id=ac.result.familyResult.relationId;
  const relation='[data-family-section="顯示居民2（戀人）"]',date=relation+' [data-family-field="約會項目"]';
  const refresh=async()=>{await rememberDOM();await click(ch,"#family-refresh");await refreshed();};
  await refresh();
  const displayed=await opts(date);assert.equal(displayed.length,55);
  for(const [i,d] of raw.entries()){assert.equal(displayed[i][0],d.name);assert.ok(displayed[i][1].startsWith(dateTitles[d.name]+"｜"));assert.ok(displayed[i][1].endsWith("｜"+d.hours+" 小時｜回憶 "+d.memories.join("/")));assert.doesNotMatch(dateTitles[d.name]+dateMessages[d.message],/[\u3040-\u30ff]/);}
  const state=()=>dbCall(d=>({rel:d.prepare("SELECT * FROM family_relations WHERE id=?").get(id),money:d.prepare("SELECT money FROM characters WHERE user_id=1").get().money,receipts:d.prepare("SELECT COUNT(*) n FROM family_receipts").get().n}),true);
  const invalidBefore=state();assert.equal((await call(a,"family/action",{action:"date",relationId:id,name:"打網球",payment:"cash",requestId:"v50_invalid_date"})).status,400);assert.deepEqual(state(),invalidBefore);
  // Controlled eligibility only: avoid waiting 55 real cooldown periods. Each date is actually selected and submitted in Chrome.
  for(const [i,d] of raw.entries()){
   if(i){dbCall(db=>db.prepare("UPDATE family_relations SET next_date=0,last_actor=NULL WHERE id=?").run(id));await refresh();}
   await choose(date,d.name);const prior=state();
   await rememberDOM();await click(ch,relation+' [data-family-button="邀約"]');await refreshed();
   const entry=(await actions()).at(-1);assert.equal(entry.status,200,JSON.stringify(entry.result));assert.equal(entry.request.name,d.name);assert.equal(entry.request.relationId,id);assert.equal(entry.request.payment,"cash");assert.ok(entry.request.requestId);
   assert.equal(entry.result.familyResult.message,d.message);assert.equal(entry.result.familyResult.cost,d.cost);
   const after=state();assert.equal(after.rel.last_message,d.message);assert.equal(after.rel.previous_message,prior.rel.last_message);assert.equal(after.money,prior.money-d.cost);assert.equal(after.receipts,prior.receipts+1);assert.deepEqual(JSON.parse(after.rel.memories_json),JSON.parse(prior.rel.memories_json).map((v,k)=>v+d.memories[k]));
   const text=await evaluate(ch,`document.querySelector(${JSON.stringify(relation)}).textContent`);
   assert.ok(text.includes("上次："+dateMessages[d.message]+"｜前次："+(dateMessages[prior.rel.last_message]??prior.rel.last_message)),text);
  }
  for(const width of [768,375])await viewport(ch,width,900);
  assert.deepEqual(dbCall(d=>d.prepare("PRAGMA foreign_key_check").all(),true),[]);
  console.log("V50_FAMILY_DISPLAY "+JSON.stringify({fields:8,dates:55,realChrome:true,realWire:true,sqlite:true,invalidLocalizedInput:true,controlledEligibility:true,controlledRng:true,human:false,translationSnapshot:true}));
 }finally{await ch?.stop();await srv.stop();}
});
