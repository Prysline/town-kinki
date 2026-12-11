import assert from "node:assert/strict";
import {readFileSync,writeFileSync} from "node:fs";
const [input,output,variant]=process.argv.slice(2);assert.ok(["replay","strict"].includes(variant));
const original=readFileSync(input,"utf8");
const mark='test("Chrome AP-05：四城已保存地圖的 C8 與其他溫泉格、C 聯賽入口及新版靜態資源快取"';
const parts=original.split(mark);assert.equal(parts.length,2);
function once(s,from,to){assert.equal(s.split(from).length,2,"unique transform anchor");return s.replace(from,to);}
const setup="    const observed=[];";
const setupNew=setup+"\n    await chrome.send('Page.addScriptToEvaluateOnNewDocument',{source:"+"\"(function early(){\\n  const game=document.querySelector(\\\"#game\\\"),lobby=document.querySelector(\\\"#solo-lobby\\\"),cont=document.querySelector(\\\"#solo-continue\\\");\\n  Object.defineProperty(window,\\\"__v155Early\\\",{value:{origin:performance.timeOrigin,now:performance.now(),ready:document.readyState,gameExists:!!game,lobbyExists:!!lobby,continueExists:!!cont,legacyReady:!game?.hidden||!lobby?.hidden,legacyContinue:!lobby?.hidden,strictReady:game?.hidden===false||lobby?.hidden===false,strictContinue:lobby?.hidden===false}});\\n})()\""+"});";
const reload='      await chrome.send("Page.reload");';
const reloadNew="      const oldOrigin=await evaluate(chrome,'performance.timeOrigin');\n"+reload;
const ready="      await until(chrome,\"!document.querySelector('#game')?.hidden||!document.querySelector('#solo-lobby')?.hidden\",\"保存地圖重載\");";
const cont="      if(await evaluate(chrome,\"!document.querySelector('#solo-lobby')?.hidden\"))await click(chrome,\"#solo-continue\");";
const map="      await until(chrome,\"!document.querySelector('#game')?.hidden&&Boolean(document.querySelector('#town-map button[aria-label^=\\\"C8：\\\"]'))\",\"四城地圖已呈現\");";
const readyNew=variant==="strict"?"      await until(chrome,'performance.timeOrigin!=='+JSON.stringify(oldOrigin)+\"&&(document.querySelector('#game')?.hidden===false||document.querySelector('#solo-lobby')?.hidden===false)\",\"保存地圖重載\");":ready;
const contNew=variant==="strict"?"      if(await evaluate(chrome,\"document.querySelector('#solo-lobby')?.hidden===false\"))await click(chrome,\"#solo-continue\");":cont;
const mapNew=variant==="strict"?"      await until(chrome,\"document.querySelector('#game')?.hidden===false&&Boolean(document.querySelector('#town-map button[aria-label^=\\\"C8：\\\"]'))\",\"四城地圖已呈現\");":map;
const witness=[
"      const early=await evaluate(chrome,'window.__v155Early');",
"      assert.ok(early);assert.notEqual(early.origin,oldOrigin);",
"      assert.equal(early.gameExists,false);assert.equal(early.lobbyExists,false);assert.equal(early.continueExists,false);",
"      assert.equal(early.legacyReady,true);assert.equal(early.legacyContinue,true);assert.equal(early.strictReady,false);assert.equal(early.strictContinue,false);",
"      const beforeReplay=await evaluate(chrome,\"({origin:performance.timeOrigin,game:document.querySelector('#game').hidden,lobby:document.querySelector('#solo-lobby').hidden,button:document.querySelector('#solo-continue').getBoundingClientRect().width})\");",
"      assert.equal(beforeReplay.origin,early.origin);assert.equal(beforeReplay.game,false);assert.equal(beforeReplay.lobby,true);assert.equal(beforeReplay.button,0);",
...(variant==="replay"?[
"      let rejection=null;",
"      try{if(early.legacyContinue)await click(chrome,'#solo-continue');}catch(e){rejection={code:e.code,message:e.message};}",
"      assert.equal(rejection?.code,'ERR_ASSERTION');assert.match(rejection.message,/zero-size/);",
"      console.log('V155_AP05_CONTROLLED_REPLAY '+JSON.stringify({townId,early,beforeReplay,rejection,controlled:true,human:false,naturalHistoricalReproduction:false}));"
]:[
"      assert.equal(early.strictContinue,false);",
"      console.log('V155_AP05_STRICT '+JSON.stringify({townId,early,beforeReplay,controlledObserver:true,human:false}));"
])
].join("\n");
const mapWithWitness=mapNew+"\n"+witness;
let tail=once(once(parts[1],setup,setupNew),reload,reloadNew);
if(variant==="strict"){tail=once(once(tail,ready,readyNew),cont,contNew);}
tail=once(tail,map,mapWithWitness);
const derived=parts[0]+mark+tail;
let reverse=once(tail,mapWithWitness,map);
if(variant==="strict"){reverse=once(once(reverse,contNew,cont),readyNew,ready);}
reverse=once(once(reverse,reloadNew,reload),setupNew,setup);
assert.equal(parts[0]+mark+reverse,original);
writeFileSync(output,derived,{flag:"wx"});
console.log("V155_AP05_DERIVED "+JSON.stringify({variant,reverseExact:true,originalBytes:Buffer.byteLength(original),derivedBytes:Buffer.byteLength(derived)}));
