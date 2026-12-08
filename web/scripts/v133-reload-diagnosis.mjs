import assert from "node:assert/strict";
import {readFileSync,writeFileSync} from "node:fs";
const [input,output,mode]=process.argv.slice(2);
const source=readFileSync(input,"utf8");
const marker='test("Chrome 戰鬥事件 #38：真實事件結算後的彈窗與375px背包"';
const idx=source.indexOf(marker);assert.ok(idx>=0);
const end=source.indexOf('\n});',idx)+4;assert.ok(end>idx);
const old='    await chrome.send("Page.reload");await until(chrome,"!document.querySelector(\'#game\')?.hidden||!document.querySelector(\'#solo-lobby\')?.hidden","重載角色");\n    if(await evaluate(chrome,"!document.querySelector(\'#solo-lobby\')?.hidden"))await click(chrome,"#solo-continue");';
const block=source.slice(idx,end);assert.equal(block.split(old).length,2);
const instrumentation='    const oldDocument=await evaluate(chrome,"performance.timeOrigin");\n'+
'    const trace=async(label)=>console.log("V133_TAP137 "+JSON.stringify({label,oldDocument,actual:await evaluate(chrome,"(()=>{const inspect=id=>{const e=document.querySelector(id);if(!e)return null;const r=e.getBoundingClientRect();return {hidden:e.hidden,ancestorHidden:!!e.closest(\\\'[hidden]\\\'),width:r.width,height:r.height}};return {origin:location.origin,timeOrigin:performance.timeOrigin,ready:document.readyState,game:inspect(\\\'#game\\\'),lobby:inspect(\\\'#solo-lobby\\\'),button:inspect(\\\'#solo-continue\\\'),oldReady:!document.querySelector(\\\'#game\\\')?.hidden||!document.querySelector(\\\'#solo-lobby\\\')?.hidden}})()") }));\n'+
'    await trace("before-reload");await chrome.send("Page.reload");await trace("after-reload");\n';
const original='    await until(chrome,"!document.querySelector(\'#game\')?.hidden||!document.querySelector(\'#solo-lobby\')?.hidden","重載角色");\n    await trace("original-ready");\n    if(await evaluate(chrome,"!document.querySelector(\'#solo-lobby\')?.hidden")){await trace("before-original-click");try{await click(chrome,"#solo-continue");}catch(error){await trace("original-click-failure");throw error;}}\n';
const guarded='    const newDocument="location.origin==="+JSON.stringify(new URL(web.url).origin)+"&&performance.timeOrigin!=="+JSON.stringify(oldDocument)+"&&document.readyState===\'complete\'";\n'+
'    const visible=selector=>`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.closest(\\\'[hidden]\\\'))return false;const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&e.checkVisibility({contentVisibilityAuto:true,visibilityProperty:true});})()`;\n'+
'    const gameReady=visible("#game"),lobbyReady=visible("#solo-lobby")+"&&"+visible("#solo-continue")+"&&!document.querySelector(\'#solo-continue\').disabled";\n'+
'    await until(chrome,newDocument+"&&("+gameReady+"||("+lobbyReady+"))","V133 新文件及可見入口");await trace("guarded-ready");\n'+
'    if(await evaluate(chrome,lobbyReady))await click(chrome,"#solo-continue");\n    await until(chrome,newDocument+"&&"+gameReady,"V133 新文件主畫面");\n';
assert.ok(["observe","guarded"].includes(mode));
const next=block.replace(old,instrumentation+(mode==="observe"?original:guarded));
// Ensure the complete event text, language and three-viewport original assertion suffix is unchanged.
const suffix='    await until(chrome,"!document.querySelector(\'#event-popup\')?.hidden';
assert.equal(next.slice(next.indexOf(suffix)),block.slice(block.indexOf(suffix)));
writeFileSync(output,source.slice(0,idx)+next+source.slice(end));
