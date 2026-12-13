import test from "node:test";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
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
const {storeTownMap}=await import(pathToFileURL(join(root,"src/town-storage.mjs")).href);
function dbRun(dir,fn){const db=new DatabaseSync(join(dir,"multi.sqlite"));try{db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000");return fn(db);}finally{db.close();}}
const table=(dir,t)=>dbRun(dir,db=>db.prepare("SELECT * FROM "+t+" ORDER BY rowid").all());
async function account(s,i){const r=await req(s,"register",{username:"v166test_"+i,password:"isolated-v166-"+i});assert.equal(r.status,200);await ok(s,"character",{name:"驗證房牌"+i,gender:"other",stats},r.cookie);return r.cookie;}
async function err(s,path,data,cookie,status,pattern){const r=await req(s,path,data,cookie);assert.equal(r.status,status,JSON.stringify(r.data));assert.match(r.data.error,pattern);return r.data;}

const map=(dir,town,entries)=>dbRun(dir,db=>{const tiles=Array(192).fill("");for(const [i,symbol] of entries)tiles[i]=symbol;storeTownMap(db,town,{tiles},"web-edited");});
const funds=(dir,id)=>{const row=table(dir,"characters").find(c=>c.user_id===id);return {money:row.money,bank:row.bank};};
const snapshot=(dir,names)=>Object.fromEntries(names.map(t=>[t,table(dir,t)]));
const roomTables=["room_settings","room_posts"];
const cardTables=["arcade_highlow_state","arcade_highlow_rounds","arcade_donut_tables","arcade_donut_rounds"];
test("V166 M94 actual four-account room config post delete permissions live cooldown and restart",{timeout:120000},async()=>{
 const dir=mkdtempSync(join(tmpdir(),"town-v166-room-"));let s;
 try{
  s=await start("multi",dir);
  const a=await account(s,1),b=await account(s,2),c=await account(s,3),d=await account(s,4);
  const [owner,guest,other,far]=table(dir,"characters");
  assert.equal(far.town_id,0);
  map(dir,3,[[0,"空地2"],[1,"銀行"]]);map(dir,0,[]);
  dbRun(dir,db=>{db.prepare("UPDATE characters SET town_id=3,money=20000000 WHERE user_id IN (?,?,?)").run(owner.user_id,guest.user_id,other.user_id);});
  const deposit=await ok(s,"bank",{action:"deposit",amount:10000000},a);assert.equal(deposit.bankResult.bank,10000000);
  const built=await ok(s,"house/build",{row:0,column:0,image:"house/kamakura.gif",interiorRank:3,payment:"bank"},a);
  const houseId=built.houseResult.houseId;assert.equal(built.houseResult.quote.total,6500000);
  const conf="house/room/config",post="house/room/post",del="house/room/delete",visit="house/visit?houseId="+houseId;
  const slots=[{type:"0",title:"留言板",url:""}],input={houseId,slots};
  let before=snapshot(dir,roomTables);
  await err(s,conf,{...input,userId:owner.user_id},b,400,/只有屋主/);
  await err(s,conf,input,d,400,/城鎮/);
  await err(s,conf,{houseId,slots:[]},a,400,/數量/);
  assert.equal((await req(s,conf,input)).status,401);
  assert.deepEqual(snapshot(dir,roomTables),before);
  assert.deepEqual((await ok(s,conf,{...input,userId:guest.user_id},a)).roomResult,input);
  const guestView=await ok(s,visit,undefined,b);assert.equal(guestView.owner,false);assert.equal(guestView.canPost,true);assert.equal(guestView.editableSlots,null);
  const first=(await ok(s,post,{houseId,slotIndex:0,body:"  訪客留言  ",userId:owner.user_id},b)).roomResult;
  const row=table(dir,"room_posts")[0];assert.equal(row.id,first.postId);assert.equal(row.owner_user_id,owner.user_id);assert.equal(row.author_user_id,guest.user_id);assert.equal(row.body,"訪客留言");assert.equal(row.board_type,"0");
  before=snapshot(dir,roomTables);assert.ok(Date.now()-row.created_at<5000,"live early window missed");
  await err(s,post,{houseId,slotIndex:0,body:"過早"},b,400,/五秒/);
  await err(s,del,{houseId,postId:first.postId,userId:owner.user_id},c,400,/權限/);
  assert.deepEqual(snapshot(dir,roomTables),before);
  await pause(Math.max(0,row.created_at+5050-Date.now()));
  const second=(await ok(s,post,{houseId,slotIndex:0,body:"再次發文"},b)).roomResult;
  const rows=table(dir,"room_posts");assert.equal(rows.length,2);assert.ok(rows[1].created_at-row.created_at>=5000);
  assert.deepEqual((await ok(s,visit,undefined,c)).posts.map(x=>x.body),["再次發文","訪客留言"]);
  await ok(s,conf,{houseId,slots:[{type:"3",title:"屋主公告"}]},a);
  before=snapshot(dir,roomTables);await err(s,post,{houseId,slotIndex:0,body:"越權公告"},b,400,/權限/);
  await err(s,del,{houseId,postId:first.postId},a,400,/未公開/);
  assert.deepEqual(snapshot(dir,roomTables),before);
  const announcement=(await ok(s,post,{houseId,slotIndex:0,body:"屋主公告"},a)).roomResult;
  assert.equal((await ok(s,visit,undefined,b)).posts[0].body,"屋主公告");
  await stop(s);s=null;s=await start("multi",dir);
  assert.equal((await ok(s,visit,undefined,b)).posts[0].id,announcement.postId);
  await ok(s,conf,input,a);
  assert.deepEqual((await ok(s,visit,undefined,b)).posts.map(x=>x.id),[second.postId,first.postId]);
  await ok(s,del,{houseId,postId:first.postId},b);await ok(s,del,{houseId,postId:second.postId},a);
  assert.deepEqual((await ok(s,visit,undefined,b)).posts,[]);
  assert.deepEqual(table(dir,"room_posts").map(x=>x.id),[announcement.postId]);
  assert.deepEqual(dbRun(dir,db=>db.prepare("PRAGMA foreign_key_check").all()),[]);
  console.log("V166_ROOM "+JSON.stringify({accounts:4,ownerAndVisitor:true,anonymous401:true,crossTown:true,crossAccount:true,actualFiveSeconds:true,elapsed:rows[1].created_at-row.created_at,hiddenBoardDeleteRejected:true,authorAndOwnerDelete:true,restart:true,controlledMap:true,controlledFunds:true,actualHTTP:true,human:false}));
 }finally{await stop(s);rmSync(dir,{recursive:true,force:true});}
});
test("V166 M95 actual shared HighLow and three Donuts natural draws receipts isolation rollback restart",{timeout:120000},async()=>{
 const dir=mkdtempSync(join(tmpdir(),"town-v166-cards-"));let s;
 try{
  s=await start("multi",dir);const a=await account(s,1),b=await account(s,2),c=await account(s,3);
  const [one,two,far]=table(dir,"characters");
  map(dir,0,[[0,"ゲーセン"]]);map(dir,3,[]);
  dbRun(dir,db=>{db.prepare("UPDATE characters SET money=5000000").run();db.prepare("UPDATE characters SET town_id=3 WHERE user_id=?").run(far.user_id);});
  const high="arcade/highlow/play",donut="arcade/donuts/draw";
  const before=()=>({cards:snapshot(dir,cardTables),balances:[one,two,far].map(x=>funds(dir,x.user_id))});
  let saved=before();
  assert.equal((await req(s,high,{guess:"hi",requestId:"v166_anonymous"})).status,401);
  await err(s,high,{guess:"hi",requestId:"v166_far_high"},c,400,/遊樂中心/);
  await err(s,donut,{mode:"donus",requestId:"v166_far_donut"},c,400,/遊樂中心/);
  assert.deepEqual(before(),saved);
  // The trigger fails after the real natural draw and cash/chain update. Never select a draw.
  dbRun(dir,db=>db.exec("CREATE TRIGGER v166_card_fault BEFORE INSERT ON arcade_highlow_rounds BEGIN SELECT RAISE(ABORT,'v166-card-receipt-fault'); END"));
  await err(s,high,{guess:"hi",requestId:"v166_fault_high"},a,400,/v166-card-receipt-fault/);
  assert.deepEqual(before(),saved);dbRun(dir,db=>db.exec("DROP TRIGGER v166_card_fault"));
  const witnesses=[];
  const specs=[{path:high,key:"arcadeHighLowResult",table:"arcade_highlow_state",receipt:"arcade_highlow_rounds",unit:10000,faces:5,mode:"high",rule:"high"},{path:donut,key:"arcadeDonutResult",table:"arcade_donut_tables",receipt:"arcade_donut_rounds",unit:10000,faces:5,mode:"donus",rule:"different"},{path:donut,key:"arcadeDonutResult",table:"arcade_donut_tables",receipt:"arcade_donut_rounds",unit:20000,faces:5,mode:"donus2",rule:"different"},{path:donut,key:"arcadeDonutResult",table:"arcade_donut_tables",receipt:"arcade_donut_rounds",unit:100000,faces:3,mode:"donus3",rule:"same"}];
  for(const spec of specs){
   const isHigh=spec.rule==="high",input={...(isHigh?{guess:"hi"}:{mode:spec.mode}),requestId:"v166_shared_"+spec.mode};
   const outcomes=[];
   for(const [cookie,actor,other] of [[a,one,two],[b,two,one]]){
    const chain=table(dir,spec.table).find(x=>isHigh||x.mode===spec.mode);
    const cash=funds(dir,actor.user_id),untouched=funds(dir,other.user_id);
    const risk=spec.rule==="same"?spec.unit:chain.card_chain.length*spec.unit;
    const winAmount=chain.card_chain.length*spec.unit;
    const res=(await ok(s,spec.path,{...input,userId:other.user_id,now:1,randomIndex:0},cookie))[spec.key];
    assert.equal(res.replayed,false);assert.equal(res.previousCard,chain.previous_card);assert.equal(res.cardsBefore,chain.card_chain.length);
    assert.ok(Number.isInteger(res.drawnCard)&&res.drawnCard>=1&&res.drawnCard<=spec.faces);assert.ok(res.playedAt>1);
    const ref=chain.previous_card??(spec.rule==="same"?1:0),tie=res.drawnCard===ref;
    const won=isHigh?(tie||res.drawnCard>ref):spec.rule==="same"?tie:!tie;
    const delta=won?winAmount*(isHigh&&tie?2:1):-risk;
    const after=spec.rule==="same"?(won?String(res.drawnCard):chain.card_chain+res.drawnCard):(won?chain.card_chain+res.drawnCard:String(res.drawnCard));
    assert.equal(res.won,won);assert.equal(res.delta,delta);assert.equal(res.cardsAfter,after.length);
    if(isHigh){assert.equal(res.stake,risk);assert.equal(res.tie,tie);}else{assert.equal(res.risk,risk);assert.equal(res.winAmount,winAmount);}
    assert.deepEqual(funds(dir,actor.user_id),{money:cash.money+delta,bank:cash.bank});assert.deepEqual(funds(dir,other.user_id),untouched);
    const actual=table(dir,spec.table).find(x=>isHigh||x.mode===spec.mode);assert.equal(actual.previous_card,res.drawnCard);assert.equal(actual.card_chain,after);
    const receipt=table(dir,spec.receipt).find(x=>x.user_id===actor.user_id&&x.request_id===input.requestId);assert.ok(receipt);assert.equal(receipt.delta,delta);assert.equal(receipt.played_at,res.playedAt);
    saved=before();
    assert.deepEqual((await ok(s,spec.path,input,cookie))[spec.key],{...res,replayed:true});
    await err(s,spec.path,{...input,requestId:input.requestId+"_early"},cookie,400,isHigh?/10分鐘/:/冷卻/);
    await err(s,spec.path,{...input,...(isHigh?{guess:"low"}:{mode:spec.mode==="donus"?"donus2":"donus"})},cookie,400,isHigh?/不可更改猜測/:/不可更換模式/);
    assert.deepEqual(before(),saved);outcomes.push({input,cookie,res});witnesses.push({mode:spec.mode,actor:actor.user_id,drawn:res.drawnCard,delta});
   }
   assert.equal(outcomes[1].res.previousCard,outcomes[0].res.drawnCard);
  }
  assert.equal(table(dir,"arcade_highlow_rounds").length,2);assert.equal(table(dir,"arcade_donut_rounds").length,6);
  saved=before();await stop(s);s=null;s=await start("multi",dir);
  for(const [cookie,actor] of [[a,one],[b,two]]){
   const st=await ok(s,"state",undefined,cookie);
   assert.equal(st.arcadeHighLow.history.length,1);
   assert.ok(st.arcadeDonuts.modes.every(m=>m.history.length===1));
   assert.equal((await ok(s,high,{guess:"hi",requestId:"v166_shared_high"},cookie)).arcadeHighLowResult.replayed,true);
   for(const mode of ["donus","donus2","donus3"])assert.equal((await ok(s,donut,{mode,requestId:"v166_shared_"+mode},cookie)).arcadeDonutResult.replayed,true);
  }
  assert.deepEqual(before(),saved);assert.deepEqual(dbRun(dir,db=>db.prepare("PRAGMA foreign_key_check").all()),[]);
  console.log("V166_CARDS "+JSON.stringify({witnesses,rounds:8,accounts:3,naturalRNG:true,controlledMap:true,controlledFunds:true,lateReceiptRollback:true,sharedTable:true,actorIsolation:true,cooldown:true,replayAfterRestart:true,actualHTTP:true,human:false}));
 }finally{await stop(s);rmSync(dir,{recursive:true,force:true});}
});
