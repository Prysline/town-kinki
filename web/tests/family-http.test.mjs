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
  const child = spawn(process.execPath, ["src/server.mjs"], {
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


test("SC-02 real multi HTTP profile directory, typed invite acceptance, date, privacy and restart",async()=>{
 let srv=await start("multi");const directory=srv.directory;
 try{
  assert.equal((await api(srv.url,"family/overview")).status,401);
  assert.equal((await api(srv.url,"town/news")).status,401);
  const accounts=[];
  for(let i=1;i<=3;i++){
   const a=await api(srv.url,"register",{username:"family_http_"+i,password:"family-pass-123"});
   assert.equal(a.status,200);
   assert.equal((await api(srv.url,"character",{name:"家庭居民"+i,gender:i===2?"female":"male",stats:defaultStats()},a.cookie)).status,200);
   accounts.push(a);
  }
  const [a,b,c]=accounts;
  const news=async who=>{const n=await api(srv.url,"town/news",undefined,who.cookie);assert.equal(n.status,200);return n.result.news;};
  assert.deepEqual(await news(c),[]);
  const run=(who,data)=>api(srv.url,"family/action",data,who.cookie);
  const read=(who,query="")=>api(srv.url,"family/overview"+query,undefined,who.cookie);
  assert.equal((await run(a,{action:"register",input:{},requestId:"low_love"})).status,400);
  // Controlled high-LOVE prerequisite only; actual profiles, consent, date and mail via routes.
  const seed=new DatabaseSync(join(directory,"multi.sqlite"));
  try{seed.prepare("UPDATE characters SET stats_json=?,money=1000000").run(JSON.stringify({...defaultStats(),love:200}));}finally{seed.close();}
  for(const [i,who] of accounts.entries())assert.equal((await run(who,{action:"register",input:{comment:"玩家"+i},requestId:"profile_"+i})).status,200);
  const overview=(await read(a)).result;
  assert.equal(overview.profiles.length,2);assert.equal(overview.dates.length,55);
  const target=(await read(a,"?name="+encodeURIComponent("家庭居民2"))).result.profiles[0];
  assert.equal(target.name,"家庭居民2");assert.equal(target.comment,"玩家1");
  assert.equal(target.assets,1000000);
  assert.equal((await read(a,"?p1=invalid")).status,400);
  // Controlled active coupon rows; actual transfer uses the authenticated family route.
  const couponSeed=new DatabaseSync(join(directory,"multi.sqlite"));
  try{couponSeed.prepare("INSERT INTO character_coupons(user_id,quantity) SELECT user_id,CASE WHEN name=? THEN 2 ELSE 0 END FROM characters WHERE name IN (?,?) ON CONFLICT(user_id) DO UPDATE SET quantity=excluded.quantity").run("家庭居民1","家庭居民1","家庭居民2");}finally{couponSeed.close();}
  const invite={action:"invite",kind:"lover",target:target.userId,message:"<b>一起玩</b>",giftCoupon:true,requestId:"http_invite",userId:999};
  const iv=await run(a,invite);assert.equal(iv.status,200,JSON.stringify(iv.result));
  assert.equal((await run(a,invite)).result.familyResult.replayed,true);
  const inviteId=iv.result.familyResult.inviteId;
  const mail=(await api(srv.url,"state",undefined,b.cookie)).result.mailbox;
  assert.equal(mail.length,1);assert.equal(mail[0].familySubjectId,inviteId);
  assert.equal(mail[0].message,"<b>一起玩</b>");
  assert.equal(mail[0].giftName,"クーポン");assert.equal(mail[0].quantity,1);
  assert.equal((await api(srv.url,"state",undefined,a.cookie)).result.couponBalance,1);
  assert.equal((await api(srv.url,"state",undefined,b.cookie)).result.couponBalance,1);
  assert.equal((await api(srv.url,"state",undefined,c.cookie)).result.mailbox.length,0);
  const accept={action:"accept",inviteId,message:"同意",requestId:"http_accept"};
  assert.equal((await run(c,accept)).status,400);
  const accepted=await run(b,accept);assert.equal(accepted.status,200,JSON.stringify(accepted.result));
  const relationId=accepted.result.familyResult.relationId;
  assert.equal((await news(c))[0].originalMessage,"家庭居民2さんと家庭居民1さんが恋人になりました。");
  assert.deepEqual(await news(a),await news(c));
  const date={action:"date",relationId,name:"テニスをする",payment:"cash",requestId:"http_date",cost:1,now:0};
  assert.equal((await run(c,date)).status,400);
  const dated=await run(a,date);assert.equal(dated.status,200,JSON.stringify(dated.result));
  assert.equal(dated.result.familyResult.cost,3000);assert.equal(dated.result.character.money,997000);
  assert.equal((await run(a,{...date,requestId:"http_date_again"})).status,400);
  assert.equal((await run(b,{...date,requestId:"http_date_early"})).status,400);
  assert.equal((await read(c)).result.relations.length,0);
  // Controlled named child and archived food; action itself goes through the authenticated HTTP path.
  const feedSeed=new DatabaseSync(join(directory,"multi.sqlite"));let childId;
  try{
   const ids=feedSeed.prepare("SELECT user_id FROM characters WHERE name IN ('家庭居民1','家庭居民2') ORDER BY user_id").all().map(r=>r.user_id);
   const sec=Math.floor(Date.now()/1000),child={name:"測試子女",sex:"f",bornAt:sec-16*86400,lastCareAt:sec-10801,lastFedAt:sec-10801,height:50,weight:3,stats:Object.fromEntries(Object.keys(defaultStats()).map(k=>[k,0])),total:0,independent:false};
   childId=Number(feedSeed.prepare("INSERT INTO family_children(a_id,b_id,naming_actor,data_json) VALUES(?,?,?,?)").run(ids[0],ids[1],ids[0],JSON.stringify(child)).lastInsertRowid);
   const f=Array(33).fill("0");f[0]="食料品";f[1]="受控食物";f[9]="無";f[11]="10";f[21]="1";f[22]="回";f[23]="60";f[25]="500";f[26]=String(sec);f[30]=String(sec);
   feedSeed.prepare("INSERT INTO legacy_inventory_items(user_id,original_id,source_line,category,original_name,effect,durability,durability_unit,purchased_at,last_used_at,raw_fields_json) VALUES(?,'__web_retail__',1000001,?,?,?,?,?,?,?,?)").run(ids[0],f[0],f[1],f[9],1,"回",sec,sec,JSON.stringify(f));
  }finally{feedSeed.close();}
  const feed={action:"feed",childId,name:"受控食物",requestId:"http_feed"};
  assert.deepEqual((await read(a)).result.feedingFoods,[{name:"受控食物",rows:1}]);
  assert.equal((await run(c,feed)).status,400);
  const fed=await run(a,feed);assert.equal(fed.status,200,JSON.stringify(fed.result));
  assert.equal(fed.result.familyResult.consumed[0].remaining,0);
  assert.deepEqual((await read(a)).result.feedingFoods,[]);
  assert.equal((await run(a,feed)).result.familyResult.replayed,true);
  const rank={action:"rank-couples",requestId:"http_rank"};
  const ranks=await run(a,rank);
  assert.equal(ranks.status,200);assert.equal(ranks.result.familyResult.couples[0].total,5);
  assert.equal((await run(a,rank)).result.familyResult.replayed,true);
  assert.equal((await run(a,{...rank,action:"rank-children"})).status,400);
  const cross=await fetch(srv.url+"/api/family/action",{method:"POST",headers:{"Content-Type":"application/json",Cookie:a.cookie,Origin:"https://invalid.example"},body:JSON.stringify(date)});
  assert.equal(cross.status,403);
  await srv.stop({preserveData:true});srv=await start("multi",null,directory);
  assert.equal((await run(a,date)).result.familyResult.replayed,true);
  assert.equal((await run(a,feed)).result.familyResult.replayed,true);
  assert.deepEqual((await read(a)).result.feedingFoods,[]);
  assert.equal((await read(b)).result.relations[0].total,5);
  assert.equal((await run(b,{action:"break",relationId,requestId:"http_break"})).status,200);
  assert.equal((await read(a)).result.relations.length,0);
  assert.deepEqual((await news(c)).map(n=>n.category),["別れ","恋人"]);
  assert.equal((await run(a,rank)).result.familyResult.couples[0].total,5);
  assert.equal((await run(b,accept)).result.familyResult.replayed,true);
  assert.equal((await read(a)).result.relations.length,0);
  assert.deepEqual((await news(c)).map(n=>n.category),["別れ","恋人"]);
 }finally{await srv.stop();}
});
test("SC-02 solo cannot manufacture another player or family through routes",async()=>{
 const srv=await start("solo");
 try{
  assert.equal((await api(srv.url,"character",{name:"單機家庭",gender:"other",stats:defaultStats()})).status,200);
  assert.equal((await api(srv.url,"family/overview")).status,403);
  assert.equal((await api(srv.url,"family/action",{action:"invite",target:2,kind:"lover",message:"邀請",requestId:"solo_invite"})).status,403);
 }finally{await srv.stop();}
});

test("SC-02 spouse primary shop HTTP: consent, actor funding, price, revocation and restart",async()=>{
 const seed=directory=>{
  const db=new DatabaseSync(join(directory,"multi.sqlite"));
  try{
   db.exec("CREATE TABLE town_maps(town_id INTEGER PRIMARY KEY,original_name TEXT NOT NULL DEFAULT '',original_record TEXT NOT NULL DEFAULT '',source TEXT NOT NULL,tiles_json TEXT NOT NULL,updated_at INTEGER NOT NULL)");
   const tiles=Array(192).fill("");tiles[0]="空地";tiles[1]="問屋";
   db.prepare("INSERT INTO town_maps(town_id,original_name,source,tiles_json,updated_at) VALUES(3,'和歌山アイランド','legacy-import',?,?)").run(JSON.stringify(tiles),Date.now());
  }finally{db.close();}
 };
 let srv=await start("multi",seed);const directory=srv.directory;
 try{
  const accounts=[];
  for(let i=1;i<=3;i++){
   const a=await api(srv.url,"register",{username:"spouse_shop_"+i,password:"family-shop-pass"});
   assert.equal(a.status,200);
   assert.equal((await api(srv.url,"character",{name:"店鋪家庭"+i,gender:i===2?"female":"male",stats:defaultStats()},a.cookie)).status,200);
   assert.equal((await api(srv.url,"move",{townId:3},a.cookie)).status,200);accounts.push(a);
  }
  const [a,b,c]=accounts,call=(who,path,data)=>api(srv.url,path,data,who.cookie),family=(who,data)=>call(who,"family/action",data),read=who=>call(who,"state");
  const db=new DatabaseSync(join(directory,"multi.sqlite"));
  try{db.prepare("UPDATE characters SET stats_json=?,bank=100000000").run(JSON.stringify({...defaultStats(),love:200}));}finally{db.close();}
  for(const [i,who] of accounts.entries())assert.equal((await family(who,{action:"register",input:{comment:"店家"+i},requestId:"shop_profile_"+i})).status,200);
  const target=(await call(a,"family/overview?name="+encodeURIComponent("店鋪家庭2"))).result.profiles[0].userId;
  const iv=await family(a,{action:"invite",kind:"lover",target,message:"告白",requestId:"shop_lover"});
  assert.equal(iv.status,200,JSON.stringify(iv.result));
  const accepted=await family(b,{action:"accept",inviteId:iv.result.familyResult.inviteId,message:"同意",requestId:"shop_lover_accept"});
  assert.equal(accepted.status,200,JSON.stringify(accepted.result));
  const relationId=accepted.result.familyResult.relationId;
  // Controlled memory precondition, but actual proposal, typed consent, house and commerce use HTTP.
  const db2=new DatabaseSync(join(directory,"multi.sqlite"));
  try{db2.prepare("UPDATE family_relations SET memories_json='[10000,10000,10000,10000,10000]' WHERE id=?").run(relationId);}finally{db2.close();}
  const proposal=await family(a,{action:"invite",kind:"spouse",target,message:"求婚",requestId:"shop_propose"});
  assert.equal(proposal.status,200,JSON.stringify(proposal.result));
  assert.equal((await family(b,{action:"accept",inviteId:proposal.result.familyResult.inviteId,message:"同意結婚",requestId:"shop_marriage"})).status,200);
  const built=await call(a,"house/build",{row:0,column:0,image:"house/kamakura.gif",interiorRank:3,payment:"bank"});
  assert.equal(built.status,200,JSON.stringify(built.result));const houseId=built.result.houses[0].id;
  assert.equal((await read(b)).result.spouseShopHomes[0].houseId,houseId);
  assert.deepEqual((await read(c)).result.spouseShopHomes,[]);
  assert.equal((await call(b,"house/room/config",{houseId,slots:[{type:"1",title:"夫妻商店"}]})).status,200);
  const s=(await read(b)).result;
  const pick=s.wholesaleGoods.find(x=>s.shopCategories.includes(x.category)&&x.category!=="スーパー"&&x.price>=10&&x.price<=10000&&x.stock>=3);
  assert.ok(pick);
  assert.equal((await call(c,"shop/config",{houseId,category:pick.category,title:"外人"})).status,400);
  assert.equal((await call(b,"shop/config",{houseId,category:pick.category,title:"配偶商店"})).status,200);
  assert.equal((await read(a)).result.myShops[0].title,"配偶商店");
  const ownerBank=(await read(a)).result.character.bank,actorBank=(await read(b)).result.character.bank;
  const buy={houseId,sku:pick.sku,quantity:2,requestId:"spouse_http_buy"};
  assert.equal((await call(c,"wholesale/buy",buy)).status,400);
  const purchased=await call(b,"wholesale/buy",buy);assert.equal(purchased.status,200,JSON.stringify(purchased.result));
  assert.equal(purchased.result.character.bank,actorBank-pick.price*2);
  assert.equal(purchased.result.spouseShopHomes[0].inventory[0].quantity,2);
  assert.deepEqual(purchased.result.myShops,[]);
  assert.equal((await read(a)).result.character.bank,ownerBank);
  assert.equal((await read(a)).result.myShops[0].inventory[0].quantity,2);
  assert.equal((await call(b,"shop/price",{houseId,sku:pick.sku,price:pick.price})).status,200);
  assert.equal((await call(c,"shop/price",{houseId,sku:pick.sku,price:pick.price})).status,400);
  assert.equal((await call(b,"wholesale/return",{houseId,sku:pick.sku,quantity:0,requestId:"spouse_http_return"})).status,400);
  await srv.stop({preserveData:true});srv=await start("multi",null,directory);
  assert.equal((await call(b,"wholesale/buy",buy)).result.wholesaleResult.replayed,true);
  assert.equal((await read(b)).result.spouseShopHomes[0].inventory[0].quantity,2);
  assert.equal((await family(b,{action:"break",relationId,requestId:"spouse_http_divorce"})).status,200);
  assert.deepEqual((await read(b)).result.spouseShopHomes,[]);
  assert.equal((await call(b,"wholesale/buy",{...buy,requestId:"spouse_http_fresh"})).status,400);
  assert.equal((await call(b,"shop/price",{houseId,sku:pick.sku,price:pick.price})).status,400);
  assert.equal((await call(b,"shop/config",{houseId,category:pick.category,title:"失效"})).status,400);
  assert.equal((await read(a)).result.myShops[0].inventory[0].quantity,2);
  assert.equal((await call(b,"wholesale/buy",buy)).result.wholesaleResult.replayed,true);
 }finally{await srv.stop();}
});

test("SC-02 HTTP received physical coupon -> paid gift conversion -> original coupon redemption -> restart",async()=>{
 const seed=directory=>{
  const db=new DatabaseSync(join(directory,"multi.sqlite"));try{
   db.exec("CREATE TABLE town_maps(town_id INTEGER PRIMARY KEY,original_name TEXT NOT NULL DEFAULT '',original_record TEXT NOT NULL DEFAULT '',source TEXT NOT NULL,tiles_json TEXT NOT NULL,updated_at INTEGER NOT NULL)");
   const tiles=Array(192).fill("");tiles[0]="ギフト屋";tiles[1]="クーポン";
   db.prepare("INSERT INTO town_maps(town_id,original_name,source,tiles_json,updated_at) VALUES(3,'和歌山アイランド','legacy-import',?,?)").run(JSON.stringify(tiles),Date.now());
  }finally{db.close();}
 };
 let srv=await start("multi",seed);const directory=srv.directory;
 try{
  const accounts=[];
  for(let i=1;i<=3;i++){
   const a=await api(srv.url,"register",{username:"coupon_family_"+i,password:"family-coupon-pass"});
   assert.equal(a.status,200);
   assert.equal((await api(srv.url,"character",{name:"券家庭"+i,gender:i===2?"female":"male",stats:defaultStats()},a.cookie)).status,200);
   assert.equal((await api(srv.url,"move",{townId:3},a.cookie)).status,200);accounts.push(a);
  }
  const [a,b,c]=accounts,call=(who,path,data)=>api(srv.url,path,data,who.cookie),family=(who,data)=>call(who,"family/action",data),read=who=>call(who,"state");
  const db=new DatabaseSync(join(directory,"multi.sqlite"));
  try{
   db.prepare("UPDATE characters SET stats_json=?,money=1000000").run(JSON.stringify({...defaultStats(),love:200}));
   db.exec("DELETE FROM character_coupons");
   db.prepare("INSERT INTO character_coupons SELECT user_id,1 FROM characters WHERE name=?").run("券家庭1");
  }finally{db.close();}
  for(const [i,who] of accounts.entries())assert.equal((await family(who,{action:"register",input:{},requestId:"coupon_profile_"+i})).status,200);
  const target=(await call(a,"family/overview?name="+encodeURIComponent("券家庭2"))).result.profiles[0].userId;
  const invite={action:"invite",kind:"lover",target,message:"實體券",giftCoupon:true,requestId:"coupon_http_invite"};
  const iv=await family(a,invite);assert.equal(iv.status,200,JSON.stringify(iv.result));
  const first=(await read(b)).result;
  assert.equal(first.couponBalance,0);assert.equal(first.couponRewards[0].canRedeem,false);
  const item=first.giftSources.find(x=>x.name==="クーポン");
  assert.ok(item?.canConvert);assert.equal(item.canSend,false);
  const conversion={sourceLine:item.sourceLine,quantity:0,requestId:"coupon_http_convert"};
  assert.equal((await call(c,"gift/convert",conversion)).status,400);
  const converted=await call(b,"gift/convert",conversion);assert.equal(converted.status,200,JSON.stringify(converted.result));
  assert.equal(converted.result.character.money,first.character.money-50000);assert.equal(converted.result.couponBalance,1);
  assert.equal(converted.result.giftSources.some(x=>x.name==="クーポン"),false);
  const redeem={sourceIndex:0,originalName:"福引券",requestId:"coupon_http_redeem"};
  assert.equal((await call(b,"coupon/redeem",redeem)).status,200);
  assert.equal((await read(b)).result.couponBalance,0);
  await srv.stop({preserveData:true});srv=await start("multi",null,directory);
  assert.equal((await family(a,invite)).result.familyResult.replayed,true);
  assert.equal((await call(b,"gift/convert",conversion)).result.giftResult.replayed,true);
  assert.equal((await call(b,"coupon/redeem",redeem)).status,200);
  const final=(await read(b)).result;
  assert.equal(final.couponBalance,0);assert.equal(final.character.money,first.character.money-50000);
  assert.equal(final.couponRedemptions.filter(x=>x.originalName==="福引券").length,1);
  assert.equal(final.mailbox.filter(x=>x.giftName==="クーポン").length,1);
  // The original coupon redemption leaves its empty row until inventory open.
  const ledger=()=>{const db=new DatabaseSync(join(directory,"multi.sqlite"));try{
   return db.prepare("SELECT c.name,q.quantity FROM character_coupons q JOIN characters c ON c.user_id=q.user_id ORDER BY c.name").all();
  }finally{db.close();}};
  assert.deepEqual(ledger().map(row=>[row.name,row.quantity]),[["券家庭2",0]]);
  assert.equal((await api(srv.url,"inventory/open",{})).status,401);
  const forgedOpen=await call(c,"inventory/open",{userId:target});
  assert.equal(forgedOpen.status,400);
  assert.match(forgedOpen.result.error,/開啟持有物不接受外部條件/);
  assert.deepEqual((await call(c,"inventory/open",{})).result,{removed:false});
  assert.deepEqual(ledger().map(row=>[row.name,row.quantity]),[["券家庭2",0]]);
  assert.deepEqual((await call(b,"inventory/open",{})).result,{removed:true});
  assert.deepEqual((await call(b,"inventory/open",{})).result,{removed:false});
  assert.deepEqual(ledger(),[]);
  // Controlled replenishment of sender, then actual HTTP send proves absent-row branch.
  const more=new DatabaseSync(join(directory,"multi.sqlite"));try{
   more.prepare("INSERT INTO character_coupons SELECT user_id,2 FROM characters WHERE name=?").run("券家庭1");
  }finally{more.close();}
  assert.deepEqual((await call(a,"inventory/open",{})).result,{removed:false});
  const again=await call(a,"gift/send",{giftCoupon:true,quantity:1,recipientName:"券家庭2",message:"清除空列後再收券",requestId:"coupon_after_open"});
  assert.equal(again.status,200,JSON.stringify(again.result));
  assert.equal(again.result.couponBalance,1);
  const afterOpen=(await read(b)).result;
  assert.equal(afterOpen.couponBalance,0);
  assert.equal(afterOpen.giftSources.find(x=>x.name==="クーポン").quantity,1);
  assert.equal(afterOpen.couponRedemptions.filter(x=>x.originalName==="福引券").length,1);
  assert.deepEqual(ledger().map(row=>[row.name,row.quantity]),[["券家庭1",1]]);
  // Controlled empty ledger beside a genuinely received physical coupon.
  const empty=new DatabaseSync(join(directory,"multi.sqlite"));try{
   empty.prepare("INSERT INTO character_coupons SELECT user_id,0 FROM characters WHERE name IN ('券家庭2','券家庭3')").run();
  }finally{empty.close();}
  const physical=afterOpen.giftSources.find(x=>x.name==="クーポン");
  const use={sourceLine:physical.sourceLine,requestId:"coupon_physical_use"};
  assert.equal((await call(c,"inventory/legacy/use",use)).status,400);
  assert.deepEqual(ledger().map(row=>[row.name,row.quantity]),[["券家庭1",1],["券家庭2",0],["券家庭3",0]]);
  const used=await call(b,"inventory/legacy/use",use);
  assert.equal(used.status,200,JSON.stringify(used.result));
  assert.equal(used.result.itemUseResult.replayed,false);
  assert.equal(used.result.couponBalance,0);
  assert.equal(used.result.character.money,afterOpen.character.money);
  assert.equal(used.result.giftSources.some(x=>x.name==="クーポン"),false);
  assert.deepEqual(ledger().map(row=>[row.name,row.quantity]),[["券家庭1",1],["券家庭3",0]]);
  assert.equal((await call(b,"gift/convert",{sourceLine:physical.sourceLine,quantity:1,requestId:"coupon_used_convert"})).status,400);
  await srv.stop({preserveData:true});srv=await start("multi",null,directory);
  assert.equal((await call(b,"inventory/legacy/use",use)).result.itemUseResult.replayed,true);
  assert.deepEqual(ledger().map(row=>[row.name,row.quantity]),[["券家庭1",1],["券家庭3",0]]);
 }finally{await srv.stop();}
});

test("一般寄券 HTTP：指定份數、收到實體券部分轉換、重啟回執與隔離",async()=>{
 let srv=await start("multi",directory=>{
  const db=new DatabaseSync(join(directory,"multi.sqlite"));
  try{
   db.exec("CREATE TABLE town_maps(town_id INTEGER PRIMARY KEY,original_name TEXT NOT NULL DEFAULT '',original_record TEXT NOT NULL DEFAULT '',source TEXT NOT NULL,tiles_json TEXT NOT NULL,updated_at INTEGER NOT NULL)");
   const tiles=Array(192).fill("");tiles[0]="ギフト屋";tiles[1]="クーポン";
   db.prepare("INSERT INTO town_maps(town_id,original_name,source,tiles_json,updated_at) VALUES(3,'和歌山アイランド','legacy-import',?,?)").run(JSON.stringify(tiles),Date.now());
  }finally{db.close();}
 });
 const directory=srv.directory;
 try{
  const accounts=[];
  for(let i=1;i<=3;i++){
   const a=await api(srv.url,"register",{username:"mail_coupon_"+i,password:"mail-coupon-pass"});
   assert.equal(a.status,200);
   assert.equal((await api(srv.url,"character",{name:"寄券居民"+i,gender:"male",stats:defaultStats()},a.cookie)).status,200);
   assert.equal((await api(srv.url,"move",{townId:3},a.cookie)).status,200);accounts.push(a);
  }
  const [a,b,c]=accounts,call=(who,path,data)=>api(srv.url,path,data,who.cookie),read=async who=>(await call(who,"state")).result;
  const db=new DatabaseSync(join(directory,"multi.sqlite"));
  try{
   db.exec("DELETE FROM character_coupons; UPDATE characters SET money=1000000");
   db.prepare("INSERT INTO character_coupons SELECT user_id,4 FROM characters WHERE name=?").run("寄券居民1");
  }finally{db.close();}
  const send={giftCoupon:true,quantity:3,recipientName:"寄券居民2",message:"三張券",requestId:"general_coupon_send"};
  assert.equal((await call(c,"gift/send",send)).status,400);
  assert.equal((await call(a,"gift/send",{...send,sourceLine:0})).status,400);
  const sent=await call(a,"gift/send",send);assert.equal(sent.status,200,JSON.stringify(sent.result));
  assert.equal(sent.result.couponBalance,1);
  const received=await read(b),row=received.giftSources.find(x=>x.name==="クーポン");
  assert.equal(received.couponBalance,0);assert.ok(row?.canConvert);assert.equal(row.quantity,3);
  assert.equal(received.mailbox.filter(x=>x.giftName==="クーポン")[0].quantity,3);
  const conversion={sourceLine:row.sourceLine,quantity:2,requestId:"general_coupon_partial"};
  assert.equal((await call(c,"gift/convert",conversion)).status,400);
  const converted=await call(b,"gift/convert",conversion);assert.equal(converted.status,200,JSON.stringify(converted.result));
  assert.equal(converted.result.couponBalance,2);
  assert.equal(converted.result.character.money,received.character.money-50000);
  assert.equal(converted.result.giftSources.find(x=>x.name==="クーポン").quantity,1);
  await srv.stop({preserveData:true});srv=await start("multi",null,directory);
  assert.equal((await call(a,"gift/send",send)).result.giftResult.replayed,true);
  assert.equal((await call(b,"gift/convert",conversion)).result.giftResult.replayed,true);
  const final=await read(b);assert.equal(final.couponBalance,2);
  assert.equal(final.character.money,received.character.money-50000);
  assert.equal(final.giftSources.find(x=>x.name==="クーポン").quantity,1);
  assert.equal(final.mailbox.filter(x=>x.giftName==="クーポン").length,1);
  const third=await read(c);assert.equal(third.couponBalance,0);
  assert.equal(third.giftSources.some(x=>x.name==="クーポン"),false);
  // Ordinary use after partial conversion consumes only the physical remainder.
  const use={sourceLine:row.sourceLine,requestId:"general_coupon_use_left"};
  const used=await call(b,"inventory/legacy/use",use);
  assert.equal(used.status,200,JSON.stringify(used.result));
  assert.equal(used.result.couponBalance,2);
  assert.equal(used.result.character.money,final.character.money);
  assert.equal(used.result.giftSources.some(x=>x.name==="クーポン"),false);
  assert.equal((await call(b,"inventory/legacy/use",use)).result.itemUseResult.replayed,true);
  assert.equal((await call(b,"gift/convert",{...conversion,quantity:1,requestId:"general_coupon_exhausted"})).status,400);
  // Separate genuinely mailed physical coupon; controlled aging only (not a natural 60-second run).
  const sentToThird=await call(a,"gift/send",{...send,quantity:1,recipientName:"寄券居民3",requestId:"physical_sale_http_send"});
  assert.equal(sentToThird.status,200,JSON.stringify(sentToThird.result));
  const preSale=await read(c),q=preSale.physicalCouponSaleOptions[0];
  assert.equal(q.quantity,1);assert.equal(q.price,0);assert.equal(q.canSell,false);
  const sale={itemId:q.itemId,sourceLine:q.sourceLine,requestId:"physical_sale_http_receipt"};
  assert.equal((await call(c,"inventory/coupon/sell",sale)).status,400);
  assert.equal((await call(b,"inventory/coupon/sell",sale)).status,400);
  const controlled=new DatabaseSync(join(directory,"multi.sqlite"));
  try{
   const old=controlled.prepare("SELECT raw_fields_json FROM legacy_inventory_items WHERE id=?").get(q.itemId);
   const fields=JSON.parse(old.raw_fields_json),purchased=Math.floor(Date.now()/1000)-61;
   fields[30]=String(purchased);
   controlled.prepare("UPDATE legacy_inventory_items SET purchased_at=?,raw_fields_json=? WHERE id=?").run(purchased,JSON.stringify(fields),q.itemId);
  }finally{controlled.close();}
  const ready=await read(c);assert.equal(ready.physicalCouponSaleOptions[0].canSell,true);
  const sold=await call(c,"inventory/coupon/sell",sale);assert.equal(sold.status,200,JSON.stringify(sold.result));
  assert.equal(sold.result.physicalCouponSaleResult.price,0);
  assert.equal(sold.result.physicalCouponSaleResult.quantity,1);
  assert.equal(sold.result.couponBalance,0);
  assert.equal(sold.result.character.money,preSale.character.money);
  assert.deepEqual(sold.result.physicalCouponSaleOptions,[]);
  assert.equal(sold.result.giftSources.some(x=>x.name==="クーポン"),false);
  await srv.stop({preserveData:true});srv=await start("multi",null,directory);
  assert.equal((await call(c,"inventory/coupon/sell",sale)).result.physicalCouponSaleResult.replayed,true);
  assert.equal((await read(b)).couponBalance,2);
 }finally{await srv.stop();}
});
