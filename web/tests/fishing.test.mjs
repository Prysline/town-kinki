import {initBankTables} from "../src/banking.mjs";
import {readLegacyMonoOrder} from "../src/legacy-mono-order.mjs";
import {initInventoryDirectSaleTables,sellOrdinaryInventoryCandidate} from "../src/inventory-direct-sale-transaction.mjs";
import {createFishingRoutes} from "../src/routes/fishing.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync,mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {legacyInventorySeenLine} from "../src/legacy-inventory-identity.mjs";
import {execFileSync} from "node:child_process";
import {heldInventoryRows} from "../src/inventory-life.mjs";
import {projectPurchasedDirectSale,listPurchasedDirectSaleProjections} from "../src/inventory-direct-sale-retail.mjs";
import {DatabaseSync} from "node:sqlite";
import {decodeLegacyText} from "../src/engine.mjs";
import {initTownMapTable,storeTownMap} from "../src/town-storage.mjs";
import {initFishingTables,parseOriginalFishing,ensureFishingStock,
  buyFishingBait,castFishing,sellFishingCatch,fishingOverview,
  FISHING_ITEM_ORIGIN,FISHING_STACK_LIMIT} from "../src/fishing.mjs";

const source=parseOriginalFishing(
  decodeLegacyText(readFileSync(new URL("../../dat_dir/syouhin.cgi",import.meta.url))),
  decodeLegacyText(readFileSync(new URL("../../sea.cgi",import.meta.url))),
  decodeLegacyText(readFileSync(new URL("../../hanbai1.cgi",import.meta.url)))
);
const now=Date.parse("2026-11-21T10:00:00Z");
const day="2026-11-21";
function setup({tiles=["販売1","釣り"],money=100000,filename=":memory:"}={}){
  const db=new DatabaseSync(filename);
  db.exec([
    "PRAGMA foreign_keys=ON;",
    "CREATE TABLE users(id INTEGER PRIMARY KEY);",
    "CREATE TABLE characters(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,",
    "town_id INTEGER NOT NULL,money INTEGER NOT NULL);",
    "INSERT INTO users(id) VALUES(1),(2);",
    "INSERT INTO characters(user_id,town_id,money) VALUES(1,0,"+money+"),(2,0,100000);"
  ].join(" "));
  initTownMapTable(db);
  const map=Array(192).fill("");
  for(let i=0;i<tiles.length;i++)map[i]=tiles[i];
  storeTownMap(db,0,{tiles:map},"web-edited");
  initFishingTables(db);
  ensureFishingStock(db,source.bait,day);
  return db;
}
function buy(db,sku=source.bait[0].sku,id="phase53_bait_0001",time=now){
  return buyFishingBait(db,1,source,{sku,requestId:id,now:time,day});
}
function cast(db,line,id="phase53_cast_0001",time=now,randomIndex=(n)=>0){
  return castFishing(db,1,source,{sourceLine:line,requestId:id,now:time,randomIndex});
}
function sell(db,line,id="phase53_sell_0001",time=now,randomIndex=(n)=>0){
  return sellFishingCatch(db,1,{sourceLine:line,requestId:id,now:time,randomIndex});
}
function held(db){
  return db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=1 ORDER BY source_line").all();
}
function balance(db){return db.prepare("SELECT money FROM characters WHERE user_id=1").get().money;}

test("原始 sea.cgi 的 100秒冷卻、四組三種實際魚獲、四款真正餌料與所有售價以原始碼核對",()=>{
  assert.equal(source.intervalSeconds,100);
  assert.equal(source.bait.length,4);
  assert.deepEqual(source.bait.map(x=>x.name).sort(),[
    "小エビ","魚ルアー（小）","魚ルアー（中）","魚ルアー（大）"
  ].sort());
  assert.deepEqual(source.bait.map(x=>[x.price,x.durability,x.stock]).sort(
    (a,b)=>a[0]-b[0]
  ),[[100,1,50],[500,5,25],[1000,5,25],[5000,5,25]]);
  assert.equal(source.catches.length,4);
  assert.deepEqual(source.catches.map(g=>g.map(x=>x[1])),[
    ["小魚","ミニたこ","ホタルイカ"],
    ["中くらいの魚","クラゲ","スルメイカ"],
    ["でかい魚","ウツボ","ミズダコ"],
    ["サメ","海がめ","マグロ"]
  ]);
  assert.equal(source.catches.every(g=>g.every(x=>x.length===33)),true);
  const text=decodeLegacyText(readFileSync(new URL("../../sea.cgi",import.meta.url)));
  assert.match(text,/\$my_rand = int\(rand\(3\)\)/);
  assert.match(text,/\$turi_kankaku=100;/);
  assert.match(text,/&motimono_kensa_ev2\("\$in\{'gift_souhu'\}"\)/);
  assert.match(text,/&motimono_kensa_ev2\("\$in\{'seri_item'\}"\)/);
});

test("實際交易：買餌扣原價、釣魚扣餌並真正入庫、出售扣魚取得原版隨機價格",()=>{
  const db=setup();
  try{
    const item=source.bait.find(x=>x.name==="小エビ");
    const result=buy(db,item.sku);
    assert.equal(result.replayed,false);
    assert.equal(result.price,100);
    assert.equal(balance(db),99900);
    const bait=held(db).find(x=>x.original_name==="小エビ");
    assert.equal(bait.original_id,FISHING_ITEM_ORIGIN);
    assert.equal(bait.durability,1);
    assert.equal(JSON.parse(bait.raw_fields_json).length,33);
    assert.equal(JSON.parse(bait.raw_fields_json)[30],String(now/1000));
    const history=fishingOverview(db,1,source,now,day);
    assert.equal(history.baitGoods.length,4);
    assert.equal(history.baitOptions.length,1);
    assert.equal(history.baitGoods.find(x=>x.sku===item.sku).stock,item.stock-1);
    let rolls=[];
    const win=cast(db,bait.source_line,"phase53_cast_won",now,n=>{
      rolls.push(n);return 0;
    });
    assert.deepEqual(rolls,[3,7]);
    assert.equal(win.caught,true);
    assert.equal(win.catchName,"小魚");
    assert.equal(win.readyAt,now+100000);
    assert.equal(held(db).length,2);
    const fish=held(db).find(x=>x.original_name==="小魚");
    assert.equal(fish.original_id,FISHING_ITEM_ORIGIN);
    assert.equal(JSON.parse(fish.raw_fields_json)[0],"魚");
    assert.equal(JSON.parse(fish.raw_fields_json)[21],"1");
    assert.equal(fishingOverview(db,1,source,now,day).baitOptions.some(x=>x.name==="小魚"),true);
    assert.equal(fishingOverview(db,1,source,now,day).sellOptions.length,1);
    assert.equal(db.prepare("SELECT remaining FROM legacy_item_usage WHERE source_line=?")
      .get(bait.source_line).remaining,0);
    const price=sell(db,fish.source_line,"phase53_fish_sell",now,()=>0);
    assert.equal(price.paid,51);
    assert.equal(balance(db),99951);
    assert.equal(db.prepare("SELECT remaining FROM legacy_item_usage WHERE source_line=?")
      .get(fish.source_line).remaining,0);
    assert.equal(fishingOverview(db,1,source,now,day).sellOptions.length,0);
    const historyAfter=fishingOverview(db,1,source,now,day).history;
    assert.deepEqual(historyAfter.map(x=>x.action).slice(0,3),["sell","cast","buy"]);
  }finally{db.close();}
});

test("中魚與不中魚都扣一回，同步寫入100秒釣魚冷卻；時間未到拒絕但不重扣",()=>{
  const db=setup();
  try{
    const item=source.bait.find(x=>x.name==="魚ルアー（小）");
    const bait=buy(db,item.sku).sourceLine;
    const lose=cast(db,bait,"phase53_cast_lost",now,n=>n===5?1:0);
    assert.equal(lose.caught,false);
    assert.equal(lose.catchName,null);
    assert.equal(fishingOverview(db,1,source,now,day).baitOptions[0].remaining,4);
    assert.throws(()=>cast(db,bait,"phase53_cast_early",now+99000),/冷卻/);
    assert.equal(fishingOverview(db,1,source,now,day).baitOptions[0].remaining,4);
    const win=cast(db,bait,"phase53_cast_later",now+100000,()=>0);
    assert.equal(win.caught,true);
    assert.equal(win.catchName,"小魚");
    assert.equal(fishingOverview(db,1,source,now+100000,day).baitOptions
      .find(x=>x.sourceLine===bait).remaining,3);
  }finally{db.close();}
});

test("原版魚可當餌再次釣魚、來源真正釣魚的幻の魚才可高價出售；不得冒充原版第四獎品",()=>{
  const db=setup();
  try{
    const bait=buy(db,source.bait.find(x=>x.name==="魚ルアー（大）").sku).sourceLine;
    const rare=cast(db,bait,"phase53_bigfish_01",now,()=>0);
    assert.equal(rare.catchName,"でかい魚");
    const useFish=cast(db,rare.catchSourceLine,"phase53_fishbait_02",now+100000,()=>0);
    assert.equal(useFish.catchName,"サメ");
    const rareFish=held(db).find(x=>x.original_name==="サメ");
    assert.equal(rareFish.category,"幻の魚");
    assert.equal(fishingOverview(db,1,source,now+100000,day).baitOptions
      .some(x=>x.name==="サメ"),false,"稀有魚不是原版可直接用的餌料");
    const sold=sell(db,rareFish.source_line,"phase53_big_sell",now+100001,n=>n-1);
    assert.equal(sold.paid,100000);
    assert.equal(balance(db),100000-5000+100000);
    assert.equal(held(db).some(x=>x.original_name==="ポン・デ・リング"),false);
    assert.equal(held(db).some(x=>x.original_name==="船艦大和の一部"),false);
  }finally{db.close();}
});

test("請求重送只回放記帳結果；同 ID 不可換魚、買餌或改動作；魚價不會被前端指定",()=>{
  const db=setup();
  try{
    const item=source.bait[0];
    const bought=buy(db,item.sku,"phase53_replay_buy");
    assert.equal(buy(db,item.sku,"phase53_replay_buy").replayed,true);
    assert.equal(balance(db),100000-item.price);
    assert.throws(()=>buy(db,source.bait[1].sku,"phase53_replay_buy"),/相同操作識別碼/);
    const caught=cast(db,bought.sourceLine,"phase53_replay_cast");
    assert.equal(cast(db,bought.sourceLine,"phase53_replay_cast",now+100000,()=>1).replayed,true);
    assert.equal(fishingOverview(db,1,source,now,day).history.length,2);
    assert.equal(held(db).filter(x=>x.category==="魚").length,1);
    assert.throws(()=>sell(db,bought.sourceLine,"phase53_replay_cast"),/相同操作識別碼/);
    assert.throws(()=>cast(db,99999,"phase53_bad_bait",now+100000),/不是原版可釣魚/);
    assert.throws(()=>buy(db,"fake","phase53_fake_shop"),/不是原版/);
  }finally{db.close();}
});

test("無真實釣魚或販售建築、別人持有的餌料、無現金、售空與假道具都拒絕，資產不改變",()=>{
  const db=setup({tiles:["販売1"],money:20});
  try{
    const item=source.bait[0];
    assert.throws(()=>buy(db,item.sku,"phase53_no_cash"),/現金不足/);
    assert.equal(balance(db),20);
    assert.throws(()=>cast(db,1,"phase53_no_pond"),/沒有釣魚場/);
    db.prepare("UPDATE characters SET money=100000 WHERE user_id=1").run();
    const bought=buy(db,item.sku);
    assert.equal(bought.replayed,false);
    const tiles=Array(192).fill("");tiles[0]="釣り";
    storeTownMap(db,0,{tiles},"web-edited");
    assert.throws(()=>buy(db,item.sku,"phase53_no_store"),/沒有販售魚餌/);
    assert.throws(()=>castFishing(db,2,source,{
      sourceLine:bought.sourceLine,requestId:"phase53_cross_user",now
    }),/不是原版可釣魚/);
    assert.equal(fishingOverview(db,2,source,now,day).baitOptions.length,0);
    assert.throws(()=>sell(db,bought.sourceLine),/不是本人從釣魚獲得/);
    assert.equal(held(db).filter(x=>x.category==="餌").length,1);
  }finally{db.close();}
});

test("原版五份同魚類持有上限與25格上限阻止多領，新增失敗須回滾餌與冷卻",()=>{
  const db=setup();
  try{
    assert.equal(FISHING_STACK_LIMIT,5);
    const bait=buy(db,source.bait.find(x=>x.name==="魚ルアー（小）").sku).sourceLine;
    const first=cast(db,bait,"phase53_stack_one",now,()=>0);
    assert.equal(first.catchName,"小魚");
    const fish=held(db).find(x=>x.original_name==="小魚");
    // Web 正式漁獲可同類堆疊，不能取得五份以上。
    for(let i=1;i<5;i++){
      cast(db,bait,"phase53_stack_"+i,now+i*100000,()=>0);
    }
    assert.equal(held(db).filter(x=>x.original_name==="小魚").length,1);
    assert.equal(held(db).find(x=>x.original_name==="小魚").durability,5);
    const refill=buy(db,source.bait.find(x=>x.name==="魚ルアー（小）").sku,
      "phase53_stack_refill",now+500000).sourceLine;
    const before=db.prepare("SELECT remaining FROM legacy_item_usage WHERE source_line=?")
      .get(refill)?.remaining??5;
    assert.throws(()=>cast(db,refill,"phase53_stack_six",now+600000,()=>0),/五份持有上限/);
    // 第六次中魚超過持有上限時不能先扣掉補買的魚餌或改變下次釣魚時間。
    assert.equal(db.prepare("SELECT remaining FROM legacy_item_usage WHERE source_line=?")
      .get(refill)?.remaining??5,before);
    assert.equal(db.prepare("SELECT remaining FROM legacy_item_usage WHERE source_line=?").get(fish.source_line)?.remaining??5,5);
  }finally{db.close();}
});

test("釣魚寫入漁獲與出售記帳失敗時整筆回滾，保留 Web 現金、魚餌與出釣紀錄",()=>{
  const db=setup();
  try{
    const bait=buy(db,source.bait.find(x=>x.name==="小エビ").sku).sourceLine;
    db.exec([
      "CREATE TRIGGER stop_fish_prize BEFORE INSERT ON legacy_inventory_items",
      "WHEN NEW.category='魚' BEGIN SELECT RAISE(ABORT,'prize denied'); END;"
    ].join(" "));
    assert.throws(()=>cast(db,bait,"phase53_rollback_cast"),/prize denied/);
    assert.equal(db.prepare("SELECT remaining FROM legacy_item_usage WHERE source_line=?").get(bait),undefined);
    assert.equal(db.prepare("SELECT * FROM fishing_cooldown").all().length,0);
    assert.equal(fishingOverview(db,1,source,now,day).history.length,1);
    db.exec("DROP TRIGGER stop_fish_prize");
    const good=cast(db,bait,"phase53_rollback_cast",now,()=>0);
    assert.equal(good.caught,true);
    const money=balance(db);
    db.exec([
      "CREATE TRIGGER stop_fish_sale BEFORE INSERT ON fishing_transactions",
      "WHEN NEW.action='sell' BEGIN SELECT RAISE(ABORT,'sale denied'); END;"
    ].join(" "));
    assert.throws(()=>sell(db,good.catchSourceLine,"phase53_rollback_sale"),/sale denied/);
    assert.equal(balance(db),money);
    assert.equal(db.prepare("SELECT remaining FROM legacy_item_usage WHERE source_line=?")
      .get(good.catchSourceLine),undefined);
    db.exec("DROP TRIGGER stop_fish_sale");
    assert.equal(sell(db,good.catchSourceLine,"phase53_rollback_sale").paid,51);
    assert.equal(balance(db),money+51);
  }finally{db.close();}
});

test("餌料庫存跨日更新回原版商品份數，原版舊玩家資料根本不是釣魚必要輸入",()=>{
  const db=setup();
  try{
    const item=source.bait[0];
    buy(db,item.sku);
    assert.equal(fishingOverview(db,1,source,now,day).baitGoods[0].stock,item.stock-1);
    assert.equal(ensureFishingStock(db,source.bait,day),false);
    assert.equal(ensureFishingStock(db,source.bait,"2026-11-22"),true);
    assert.equal(fishingOverview(db,1,source,now+86400000,"2026-11-22").baitGoods[0].stock,item.stock);
    assert.equal(db.prepare("PRAGMA foreign_key_check").all().length,0);
  }finally{db.close();}
});

test("釣魚 HTTP handler 原 SQLite 買餌、重送與兩動作拒絕契約（受控 response）",()=>{
  const db=setup(),user={id:1},res={};
  let snapshots=0,clockReads=0;
  class HttpError extends Error {constructor(status,message){super(message);this.status=status;}}
  const {handleFishing}=createFishingRoutes({
    db,fishingCatalog:source,gameNow:()=>{clockReads++;return now;},GAME_TIMEZONE:"UTC",
    snapshot:u=>{assert.equal(u,user);snapshots++;return {money:balance(db)};},
    sendJson:(r,status,body)=>{assert.equal(r,res);assert.equal(status,200);return body;},HttpError
  });
  try{
    const item=source.bait.find(x=>x.name==="小エビ");
    const payload={sku:item.sku,requestId:"fishing_route_buy_0001"};
    const first=handleFishing("/api/fishing/bait/buy",res,user,payload);
    assert.equal(first.money,99900);
    assert.equal(first.fishingResult.price,100);
    assert.equal(first.fishingResult.replayed,false);
    const replay=handleFishing("/api/fishing/bait/buy",res,user,payload);
    assert.equal(replay.money,99900);
    assert.equal(replay.fishingResult.replayed,true);
    for(const [path,message] of [["/api/fishing/cast","魚餌行號不正確"],["/api/fishing/sell","漁獲行號不正確"]]){
      assert.throws(()=>handleFishing(path,res,user,{sourceLine:0,requestId:"fishing_route_invalid"}),e=>e instanceof HttpError&&e.status===400&&e.message===message);
    }
    assert.equal(clockReads,4);
    assert.equal(snapshots,2);
    assert.equal(held(db).length,1);
    assert.equal(balance(db),99900);
    assert.equal(fishingOverview(db,1,source,now,day).baitGoods.find(x=>x.sku===item.sku).stock,item.stock-1);
  }finally{db.close();}
});

 
test("販售1購餌原版 f31 與真買餌續購估價：漁獲空價不得混用漁市場價格",()=>{
  const shop=decodeLegacyText(readFileSync(new URL("../../hanbai1.cgi",import.meta.url)));
  const start=shop.indexOf("sub buy_syouhin_1 {");
  assert.ok(start>=0);
  const branches=[...shop.slice(start).matchAll(/if \(\$cashback_flag eq "on"\)\s*\{\s*\$tanka = int \([^\n]+\);\s*\}else\{\s*\$tanka = int \([^\n]+\);\s*\}/g)].map(m=>m[0]);
  assert.equal(branches.length,2);
  assert.ok(branches[0].includes("$tanka*$nokotteru_taikyuu"));
  assert.ok(!branches[1].includes("$nokotteru_taikyuu"));
  function originalPrice(block,{old=0,remaining=0,added,price}){
    const p='($tanka,$nokotteru_taikyuu,$syo_taikyuu,$katta_nedan)=@ARGV; $cashback_flag="off"; '+block+' print $tanka;';
    return Number(execFileSync("perl",["-e",p,...[old,remaining,remaining+added,price].map(String)],{encoding:"utf8"}));
  }
  assert.equal(source.catches.flat().length,12);
  assert.ok(source.catches.flat().every(f=>f[31]===""));
  for(const item of source.bait){
    const db=setup();
    try{
      assert.equal(item.rawFields[31],"");
      const first=buy(db,item.sku,"direct_bait_first",now);
      const row=heldInventoryRows(db,1,now)[0];
      const initial=originalPrice(branches[1],{added:item.durability,price:item.price});
      assert.equal(JSON.parse(row.raw_fields_json)[31],String(initial));
      assert.equal(projectPurchasedDirectSale(row,now+59999).status,"purchase-wait");
      assert.equal(projectPurchasedDirectSale(row,now+60000).price,item.price);
      assert.deepEqual(listPurchasedDirectSaleProjections(db,2,now+60000),[]);
      const next=buy(db,item.sku,"direct_bait_again",now+60000);
      assert.equal(next.sourceLine,first.sourceLine);
      const after=heldInventoryRows(db,1,now+60000)[0];
      assert.equal(after.id,row.id);
      const weighted=originalPrice(branches[0],{old:initial,remaining:item.durability,added:item.durability,price:item.price});
      assert.equal(JSON.parse(after.raw_fields_json)[31],String(weighted));
      assert.equal(projectPurchasedDirectSale(after,now+60000).price,item.price*2);
      assert.equal(balance(db),100000-item.price*2);
      assert.equal(buy(db,item.sku,"direct_bait_again",now+61000).replayed,true);
      assert.equal(balance(db),100000-item.price*2);
    }finally{db.close();}
  }
  const db=setup();
  try{
    const bait=buy(db,source.bait.find(x=>x.name==="小エビ").sku);
    const caught=cast(db,bait.sourceLine,"direct_fish_catch",now,()=>0);
    const fish=heldInventoryRows(db,1,now+60000).find(x=>x.source_line===caught.catchSourceLine);
    assert.ok(fish);
    assert.equal(JSON.parse(fish.raw_fields_json)[31],"");
    assert.equal(projectPurchasedDirectSale(fish,now+60000),null);
    assert.equal(sell(db,fish.source_line,"direct_fish_market",now+60000,()=>0).paid,51);
    assert.equal(balance(db),99951);
  }finally{db.close();}
});

test("釣魚買餌、出釣及漁獲回執身份：受控刪列後不重用、舊回執不改指新物",()=>{
  const db=setup();
  try{
    const sku=source.bait.find(x=>x.name==="小エビ").sku;
    const first=buy(db,sku,"fish_identity_first");
    const firstRow=held(db)[0];
    const remove=db.prepare("DELETE FROM legacy_inventory_items WHERE user_id=? AND source_line=?");
    assert.equal(remove.run(1,first.sourceLine).changes,1);
    assert.deepEqual(buy(db,sku,"fish_identity_first"),{...first,replayed:true});
    assert.equal(held(db).length,0);
    const bait=buy(db,sku,"fish_identity_second");
    assert.equal(bait.sourceLine,first.sourceLine+1);
    assert.notEqual(held(db)[0].id,firstRow.id);
    const caught=cast(db,bait.sourceLine,"fish_identity_cast");
    assert.equal(caught.caught,true);
    const fish=held(db).find(x=>x.source_line===caught.catchSourceLine);
    assert.ok(fish);
    assert.equal(remove.run(1,caught.catchSourceLine).changes,1);
    assert.equal(remove.run(1,bait.sourceLine).changes,1);
    assert.deepEqual(cast(db,bait.sourceLine,"fish_identity_cast",now+100000,()=>{throw Error("unexpected RNG");}),{...caught,replayed:true});
    const nextBait=buy(db,sku,"fish_identity_third",now+100000);
    assert.equal(nextBait.sourceLine,caught.catchSourceLine+1);
    const nextCatch=cast(db,nextBait.sourceLine,"fish_identity_cast2",now+100000);
    assert.notEqual(held(db).find(x=>x.source_line===nextCatch.catchSourceLine).id,fish.id);
    const sold=sell(db,nextCatch.catchSourceLine,"fish_identity_sell",now+100000);
    assert.equal(sold.paid,51);
    assert.equal(remove.run(1,nextCatch.catchSourceLine).changes,1);
    assert.equal(remove.run(1,nextBait.sourceLine).changes,1);
    const money=balance(db);
    assert.deepEqual(sell(db,nextCatch.catchSourceLine,"fish_identity_sell",now+100001,()=>{throw Error("unexpected RNG");}),{...sold,replayed:true});
    assert.equal(balance(db),money);
    const other=buyFishingBait(db,2,source,{sku,requestId:"fish_identity_other",now,day});
    const history=db.prepare("INSERT INTO legacy_item_use_history(user_id,source_line,request_id,original_name,changes_json,used_at) VALUES(?,?,?,?,?,?)");
    const high=nextCatch.catchSourceLine+1000;
    history.run(1,high,"fish_identity_use","fixture","{}",now);
    history.run(2,high+1000,"fish_identity_other_use","fixture","{}",now);
    const stock=fishingOverview(db,1,source,now,day).baitGoods.find(x=>x.sku===sku).stock;
    const count=db.prepare("SELECT COUNT(*) n FROM fishing_transactions").get().n;
    db.exec("CREATE TRIGGER reject_fish_identity BEFORE INSERT ON fishing_transactions BEGIN SELECT RAISE(ABORT,'identity blocked'); END;");
    assert.throws(()=>buy(db,sku,"fish_identity_fourth",now+200000),/identity blocked/);
    assert.equal(held(db).length,0);
    assert.equal(balance(db),money);
    assert.equal(fishingOverview(db,1,source,now,day).baitGoods.find(x=>x.sku===sku).stock,stock);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM fishing_transactions").get().n,count);
    db.exec("DROP TRIGGER reject_fish_identity");
    const final=buy(db,sku,"fish_identity_fourth",now+200000);
    assert.equal(final.sourceLine,high+1);
    assert.equal(db.prepare("SELECT source_line FROM legacy_inventory_items WHERE user_id=2").get().source_line,other.sourceLine);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
  }finally{db.close();}
});

test("普通持有物跨來源身份：買餌與漁獲新列、原交易回滾、重開及重送",()=>{
  const dir=mkdtempSync(join(tmpdir(),"town-fishing-identity-"));
  const filename=join(dir,"fishing.sqlite");
  let db;
  try{
    db=setup({filename});
    const sku=source.bait.find(x=>x.name==="小エビ").sku;
    const other=buyFishingBait(db,2,source,{sku,requestId:"fish_cross_other",now,day});
    const otherRow=db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=2").get();
    // Controlled prior cross-origin rows, not a public acquisition or cleanup.
    const insert=db.prepare([
      "INSERT INTO legacy_inventory_items(user_id,original_id,source_line,category,original_name,",
      "effect,durability,durability_unit,purchased_at,last_used_at,raw_fields_json)",
      "VALUES(?,?,?,?,?,?,?,?,?,?,?)"
    ].join(" "));
    const remove=db.prepare("DELETE FROM legacy_inventory_items WHERE user_id=? AND source_line=?");
    function reserveRemoved(userId,line){
      insert.run(userId,"__web_retail__",line,otherRow.category,otherRow.original_name,
        otherRow.effect,otherRow.durability,otherRow.durability_unit,otherRow.purchased_at,
        otherRow.last_used_at,otherRow.raw_fields_json);
      assert.equal(remove.run(userId,line).changes,1);
      assert.equal(legacyInventorySeenLine(db,userId),line);
    }
    reserveRemoved(1,9000000);reserveRemoved(2,12000000);
    const snapshot=()=>Object.fromEntries(["characters","legacy_inventory_items","legacy_item_usage",
      "legacy_inventory_identity","fishing_transactions","fishing_stock_day",
      "fishing_bait_stock","fishing_cooldown"].map(t=>[t,db.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()]));
    const fail=()=>db.exec("CREATE TRIGGER reject_cross_fish BEFORE INSERT ON fishing_transactions BEGIN SELECT RAISE(ABORT,'fish identity fault'); END");
    const clear=()=>db.exec("DROP TRIGGER reject_cross_fish");
    const beforeBuy=snapshot();fail();
    assert.throws(()=>buy(db,sku,"fish_cross_buy"),/fish identity fault/);
    assert.deepEqual(snapshot(),beforeBuy);clear();
    const bait=buy(db,sku,"fish_cross_buy");
    assert.equal(bait.sourceLine,9000001);
    assert.equal(balance(db),99900);
    assert.equal(JSON.parse(held(db)[0].raw_fields_json)[31],"100");
    // Another source is acquired/removed between the bait purchase and the cast.
    reserveRemoved(1,10000000);
    const beforeCast=snapshot();fail();
    assert.throws(()=>cast(db,bait.sourceLine,"fish_cross_cast"),/fish identity fault/);
    assert.deepEqual(snapshot(),beforeCast);clear();
    const caught=cast(db,bait.sourceLine,"fish_cross_cast");
    assert.equal(caught.caught,true);
    assert.equal(caught.catchSourceLine,10000001);
    assert.equal(legacyInventorySeenLine(db,1),10000001);
    assert.equal(legacyInventorySeenLine(db,2),12000000);
    const fish=heldInventoryRows(db,1,now).find(x=>x.source_line===caught.catchSourceLine);
    assert.ok(fish);
    assert.equal(JSON.parse(fish.raw_fields_json)[31],"");
    assert.equal(projectPurchasedDirectSale(fish,now+60000),null);
    const sold=sell(db,caught.catchSourceLine,"fish_cross_sell");
    assert.equal(sold.paid,51);
    assert.equal(balance(db),99951);
    assert.equal(db.prepare("SELECT source_line FROM legacy_inventory_items WHERE user_id=2").get().source_line,other.sourceLine);
    const committed=snapshot();
    db.close();db=undefined;
    db=new DatabaseSync(filename);db.exec("PRAGMA foreign_keys=ON");
    const noRng=()=>{throw Error("unexpected RNG on replay");};
    assert.deepEqual(buy(db,sku,"fish_cross_buy",now+100000),{...bait,replayed:true});
    assert.deepEqual(cast(db,bait.sourceLine,"fish_cross_cast",now+100000,noRng),{...caught,replayed:true});
    assert.deepEqual(sell(db,caught.catchSourceLine,"fish_cross_sell",now+100000,noRng),{...sold,replayed:true});
    assert.deepEqual(snapshot(),committed);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
  }finally{if(db)db.close();rmSync(dir,{recursive:true,force:true});}
});

test("普通出售接入真販售1魚餌：出釣後剩餘耐久、漁獲空價隔離、原序回滾與重送",()=>{
  const dir=mkdtempSync(join(tmpdir(),"town-fishing-direct-")),filename=join(dir,"sale.sqlite");
  let db;
  try{
    db=setup({filename});
    db.exec("ALTER TABLE characters ADD COLUMN bank INTEGER NOT NULL DEFAULT 0");
    initBankTables(db);initInventoryDirectSaleTables(db);
    const item=source.bait.find(x=>x.name==="魚ルアー（小）");
    assert.equal(item.price,500);assert.equal(item.durability,5);
    const first=buy(db,item.sku,"fish_direct_tx_buy");
    const row=held(db)[0],raw=JSON.parse(row.raw_fields_json);
    assert.equal(raw[31],"100");
    assert.deepEqual(readLegacyMonoOrder(db,1),[row.id]);
    const args={itemId:row.id,sourceLine:row.source_line,name:row.original_name,category:row.category,
      requestId:"fish_direct_tx_sale",day,now:now+60000};
    const tables=["characters","legacy_inventory_items","legacy_item_usage","legacy_mono_order",
      "legacy_inventory_identity","fishing_transactions","fishing_bait_stock","fishing_stock_day",
      "fishing_cooldown","inventory_direct_sales","bank_accounts","bank_tax_state",
      "bank_tax_assessments","bank_ledger","sqlite_sequence"];
    const snapshot=()=>Object.fromEntries(tables.map(t=>[t,db.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()]));
    const before=snapshot();
    assert.throws(()=>sellOrdinaryInventoryCandidate(db,1,{...args,now:now+59999}),/purchase-wait/);
    assert.deepEqual(snapshot(),before);
    const caught=cast(db,first.sourceLine,"fish_direct_tx_cast",now,()=>0);
    assert.equal(caught.caught,true);
    const later=now+Math.max(60000,Number(raw[23])*60000);
    const saleArgs={...args,now:later};
    const rows=heldInventoryRows(db,1,later);
    const bait=rows.find(x=>x.id===row.id),fish=rows.find(x=>x.source_line===caught.catchSourceLine);
    assert.equal(bait.web_remaining,4);
    assert.equal(fish.original_name,"小魚");assert.equal(JSON.parse(fish.raw_fields_json)[31],"");
    assert.deepEqual(readLegacyMonoOrder(db,1),[row.id,fish.id]);
    assert.equal(projectPurchasedDirectSale(bait,later).price,400);
    const prior=snapshot(),seen=legacyInventorySeenLine(db,1);
    assert.throws(()=>sellOrdinaryInventoryCandidate(db,2,saleArgs),/not-found/);
    assert.throws(()=>sellOrdinaryInventoryCandidate(db,1,{...saleArgs,itemId:fish.id,sourceLine:fish.source_line,
      name:fish.original_name,category:fish.category,requestId:"fish_direct_tx_blank"}),/blocked-row/);
    assert.deepEqual(snapshot(),prior);
    db.exec("CREATE TRIGGER reject_fish_direct BEFORE INSERT ON inventory_direct_sales BEGIN SELECT RAISE(ABORT,'fish sale receipt fault'); END");
    assert.throws(()=>sellOrdinaryInventoryCandidate(db,1,saleArgs),/fish sale receipt fault/);
    assert.deepEqual(snapshot(),prior);
    db.exec("DROP TRIGGER reject_fish_direct");
    const result=sellOrdinaryInventoryCandidate(db,1,saleArgs);
    assert.deepEqual(result,{itemId:row.id,sourceLine:row.source_line,name:row.original_name,category:row.category,amount:400,replayed:false});
    assert.equal(balance(db),99900);
    assert.deepEqual(held(db).map(x=>x.id),[fish.id]);
    assert.deepEqual(readLegacyMonoOrder(db,1),[fish.id]);
    assert.equal(legacyInventorySeenLine(db,1),seen);
    for(const table of ["fishing_transactions","fishing_bait_stock","fishing_stock_day","fishing_cooldown"])
      assert.deepEqual(snapshot()[table],prior[table]);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=2").get().money,100000);
    const market=sell(db,fish.source_line,"fish_direct_tx_market",later,()=>0);
    assert.equal(market.paid,51);assert.equal(balance(db),99951);
    const committed=snapshot();
    db.close();db=undefined;db=new DatabaseSync(filename);db.exec("PRAGMA foreign_keys=ON");
    initInventoryDirectSaleTables(db);
    assert.deepEqual(buy(db,item.sku,"fish_direct_tx_buy"),{...first,replayed:true});
    assert.deepEqual(cast(db,first.sourceLine,"fish_direct_tx_cast",now,()=>{throw Error("unexpected draw");}),{...caught,replayed:true});
    assert.deepEqual(sellOrdinaryInventoryCandidate(db,1,saleArgs),{...result,replayed:true});
    assert.deepEqual(sell(db,fish.source_line,"fish_direct_tx_market",later,()=>{throw Error("unexpected draw");}),{...market,replayed:true});
    assert.deepEqual(snapshot(),committed);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
  }finally{if(db)db.close();rmSync(dir,{recursive:true,force:true});}
});
