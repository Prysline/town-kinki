import {initBankTables} from "../src/banking.mjs";
import {readLegacyMonoOrder} from "../src/legacy-mono-order.mjs";
import {initInventoryDirectSaleTables,sellOrdinaryInventoryCandidate} from "../src/inventory-direct-sale-transaction.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync,mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {legacyInventorySeenLine} from "../src/legacy-inventory-identity.mjs";
import {execFileSync} from "node:child_process";
import {projectPurchasedDirectSale,listPurchasedDirectSaleProjections} from "../src/inventory-direct-sale-retail.mjs";
import {DatabaseSync} from "node:sqlite";
import {decodeLegacyText,STAT_KEYS,bodyMassIndex} from "../src/engine.mjs";
import {initTownMapTable,storeTownMap} from "../src/town-storage.mjs";
import {heldInventoryRows} from "../src/inventory-life.mjs";
import {listLegacyInventoryItems} from "../src/legacy-inventory.mjs";
import {retailItemDetails} from "../src/retail.mjs";
import {
  TREASURE_SYMBOL,TREASURE_ORIGIN,TREASURE_COOLDOWN_MS,
  TREASURE_HISTORY_LIMIT,TREASURE_BOXES,parseOriginalTreasure,initTreasureTables,
  treasureOverview,openTreasure
} from "../src/arcade-treasure.mjs";

const gamerand=decodeLegacyText(readFileSync(new URL("../../gamerand.cgi",import.meta.url)));
const original=decodeLegacyText(readFileSync(new URL("../../otakara.cgi",import.meta.url)));
const dat=decodeLegacyText(readFileSync(new URL("../../dat_dir/otakara.cgi",import.meta.url)));
const ini=decodeLegacyText(readFileSync(new URL("../../town_ini.cgi",import.meta.url)));
const source=parseOriginalTreasure(gamerand,original,dat,ini);
const NOW=Date.parse("2026-11-22T12:00:00Z");
function setup({money=100000000,building=true,health=-12,filename=":memory:"}={}){
  const db=new DatabaseSync(filename);
  db.exec([
    "PRAGMA foreign_keys=ON;",
    "CREATE TABLE users(id INTEGER PRIMARY KEY);",
    "CREATE TABLE characters(",
    "user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,",
    "town_id INTEGER NOT NULL,money INTEGER NOT NULL,bank INTEGER NOT NULL,",
    "stats_json TEXT NOT NULL,body_energy INTEGER NOT NULL,brain_energy INTEGER NOT NULL,",
    "recovered_at INTEGER NOT NULL,health_index INTEGER NOT NULL,weight REAL NOT NULL,",
    "height INTEGER NOT NULL,bmi REAL NOT NULL);",
    "INSERT INTO users(id) VALUES(1),(2);"
  ].join(" "));
  const stats=Object.fromEntries(STAT_KEYS.map(k=>[k,20]));
  const p=db.prepare([
    "INSERT INTO characters(user_id,town_id,money,bank,stats_json,body_energy,brain_energy,",
    "recovered_at,health_index,weight,height,bmi) VALUES(?,0,?,?,?,100,100,?,?,60,165,?)"
  ].join(" "));
  p.run(1,money,55555,JSON.stringify(stats),NOW,health,bodyMassIndex(165,60));
  p.run(2,100000000,33333,JSON.stringify(stats),NOW,health,bodyMassIndex(165,60));
  initTownMapTable(db);
  const tiles=Array(192).fill("");
  if(building)tiles[0]=TREASURE_SYMBOL;
  storeTownMap(db,0,{tiles},"web-edited");
  initTreasureTables(db);
  return db;
}
function open(db,{userId=1,boxKey="copper",requestId="phase61_first",
  now=NOW,index=0}={}){
  return openTreasure(db,userId,source,{boxKey,requestId,now,
    randomIndex:limit=>{assert.equal(limit,source.pools[boxKey].length-1);return index;}});
}
const funds=(db,id=1)=>db.prepare("SELECT money,bank,health_index,stats_json FROM characters WHERE user_id=?").get(id);
const rounds=db=>db.prepare("SELECT COUNT(*) n FROM arcade_treasure_rounds").get().n;
const inventory=(db,id=1,now=NOW)=>heldInventoryRows(db,id,now);
const state=(db,id=1,now=NOW)=>treasureOverview(db,id,source,now);

test("來源核對四寶箱價格、110項33欄池、五分鐘與原版最後一筆不可抽",()=>{
  assert.equal(TREASURE_SYMBOL,"ゲーセン");
  assert.equal(TREASURE_COOLDOWN_MS,300000);
  assert.equal(TREASURE_HISTORY_LIMIT,20);
  assert.deepEqual(TREASURE_BOXES.map(x=>[x.key,x.price]),[
    ["copper",500],["silver",1000],["gold",2500000],["special",500000]
  ]);
  assert.deepEqual(state(setup()).boxes.map(x=>[x.poolSize,x.selectable]),
    [[34,33],[35,34],[39,38],[110,109]]);
  assert.equal(source.pools.special.at(-1).name,"究極の純プラチナカー");
  assert.ok(source.pools.gold.at(-1).name==="究極の純プラチナカー");
  assert.throws(()=>parseOriginalTreasure("",original,dat,ini),/已變更/);
  assert.throws(()=>parseOriginalTreasure(gamerand,original.replace("$mane_dou = 500;","$mane_dou = 501;"),dat,ini),/已變更/);
  assert.throws(()=>parseOriginalTreasure(gamerand,original.replace("int(rand($#dou_takaramono))","int(rand($#dou_takaramono+1))"),dat,ini),/已變更/);
  assert.throws(()=>parseOriginalTreasure(gamerand,original,dat.replace("金塊","鉛塊"),ini),/已變更/);
});

test("銅箱抽中原版第一項：扣500元且真正寫入33欄、原始耐久和可辨識來源",()=>{
  const db=setup();
  try{
    const prize=open(db);
    assert.equal(prize.kind,"inventory");
    assert.equal(prize.itemName,"銅のメダル 国");
    assert.equal(prize.price,500);
    assert.equal(prize.rewardCash,0);
    assert.equal(funds(db).money,99999500);
    assert.equal(funds(db).bank,55555);
    assert.equal(inventory(db).length,1);
    const row=inventory(db)[0];
    assert.equal(row.original_id,TREASURE_ORIGIN);
    assert.equal(row.original_name,prize.itemName);
    assert.equal(row.category,"銅の箱");
    assert.equal(row.durability,10);
    const raw=JSON.parse(row.raw_fields_json);
    assert.equal(raw.length,33);
    assert.equal(raw[0],"銅の箱");
    assert.equal(raw[1],prize.itemName);
    assert.equal(raw[21],"10");
    assert.equal(raw[30],String(Math.floor(NOW/1000)));
    const publicItems=listLegacyInventoryItems(db,1,50,retailItemDetails,NOW);
    assert.equal(publicItems[0].origin,"treasure");
    assert.equal(publicItems[0].readOnly,false);
    assert.equal(publicItems[0].sourceLine,prize.sourceLine);
    assert.equal(state(db).history[0].itemId,prize.itemId);
  }finally{db.close();}
});

test("銀箱狀態道具：原版中銀硬幣立刻增加國語15，不會假裝物品入庫",()=>{
  const db=setup();
  try{
    const prize=open(db,{boxKey:"silver",index:1});
    assert.equal(prize.itemName,"銀のコイン 国");
    assert.equal(prize.kind,"status");
    assert.equal(prize.changes.bonuses.kokugo,15);
    assert.equal(prize.rewardCash,0);
    assert.equal(JSON.parse(funds(db).stats_json).kokugo,35);
    assert.equal(funds(db).money,99999000);
    assert.equal(inventory(db).length,0);
    assert.equal(rounds(db),1);
  }finally{db.close();}
});

test("金箱原碼金塊的ステータス零能力分支給5000萬現金，不產出金塊道具",()=>{
  const db=setup();
  try{
    const prize=open(db,{boxKey:"gold",index:0});
    assert.equal(prize.itemName,"金塊");
    assert.equal(prize.kind,"status");
    assert.equal(prize.rewardCash,50000000);
    assert.equal(funds(db).money,147500000);
    assert.equal(funds(db).bank,55555);
    assert.deepEqual(prize.changes.bonuses,{});
    assert.equal(inventory(db).length,0);
  }finally{db.close();}
});

test("銀箱冷敷獎品無能力增幅，原版仍退獎品標價300元並按原病況改善疾病",()=>{
  const db=setup({health:-12});
  try{
    const prize=open(db,{boxKey:"silver",index:0});
    assert.equal(prize.itemName,"冷えピタクール");
    assert.equal(prize.kind,"status");
    assert.equal(prize.rewardCash,300);
    assert.equal(prize.changes.healthIndex,7);
    assert.equal(funds(db).health_index,-5);
    assert.equal(funds(db).money,99999300);
    assert.equal(inventory(db).length,0);
  }finally{db.close();}
  const healthy=setup({health:50});
  try{
    const prize=open(healthy,{boxKey:"silver",index:0});
    assert.equal(prize.changes.healthIndex,0);
    assert.equal(prize.rewardCash,300);
    assert.equal(funds(healthy).health_index,50);
  }finally{healthy.close();}
});

test("特殊箱從全110個原碼候選抽，不只抽專屬兩項；末項 excluded、倒數第二項可抽",()=>{
  const db=setup();
  try{
    const first=open(db,{boxKey:"special",index:0});
    assert.equal(first.itemName,"豪華クルージング");
    assert.equal(first.kind,"inventory");
    assert.equal(first.price,500000);
    assert.equal(inventory(db)[0].category,"スペシャル");
    const last=open(db,{boxKey:"special",requestId:"phase61_penultimate",
      now:NOW+300000,index:108});
    assert.equal(last.itemName,source.pools.special[108].name);
    assert.notEqual(last.itemName,source.pools.special[109].name);
    assert.equal(rounds(db),2);
  }finally{db.close();}
});

test("五分鐘本人冷卻不限制其他玩家：跨寶箱共用冷卻、299999ms拒絕，300000ms允許",()=>{
  const db=setup();
  try{
    open(db);
    assert.equal(state(db).readyAt,NOW+300000);
    assert.throws(()=>open(db,{boxKey:"silver",requestId:"phase61_early",now:NOW+299999}),/5分鐘/);
    const other=open(db,{userId:2,boxKey:"copper",requestId:"phase61_other"});
    assert.equal(other.itemName,"銅のメダル 国");
    const next=open(db,{boxKey:"silver",index:1,now:NOW+300000,requestId:"phase61_ready"});
    assert.equal(next.kind,"status");
    assert.equal(rounds(db),3);
    assert.equal(state(db,1).history.length,2);
    assert.equal(state(db,2).history.length,1);
  }finally{db.close();}
});

test("請求碼重送不重抽、不重扣、不改箱種，甚至冷卻中也可回放原結果",()=>{
  const db=setup();
  try{
    const first=open(db,{boxKey:"silver",index:1,requestId:"phase61_idempotent"});
    const replay=open(db,{boxKey:"silver",index:0,requestId:"phase61_idempotent",now:NOW+1000});
    assert.equal(replay.replayed,true);
    assert.equal(replay.itemName,first.itemName);
    assert.equal(rounds(db),1);
    assert.equal(inventory(db).length,0);
    assert.equal(JSON.parse(funds(db).stats_json).kokugo,35);
    assert.equal(funds(db).money,99999000);
    assert.throws(()=>open(db,{boxKey:"copper",requestId:"phase61_idempotent"}),/不可變更/);
  }finally{db.close();}
});

test("同一原始物品可保留33欄依五份上限堆疊，耐久是原始值不是抽象道具數",()=>{
  const db=setup();
  try{
    for(let i=0;i<5;i++)
      open(db,{now:NOW+i*300000,requestId:"phase61_stack_"+i.toString().padStart(4,"0")});
    assert.equal(inventory(db,1,NOW+5*300000).length,1);
    assert.equal(inventory(db)[0].durability,50);
    assert.equal(JSON.parse(inventory(db)[0].raw_fields_json)[21],"50");
    assert.throws(()=>open(db,{now:NOW+5*300000,requestId:"phase61_stack_6"}),/五份耐久上限/);
    assert.equal(rounds(db),5);
    assert.equal(funds(db).money,100000000-2500);
  }finally{db.close();}
});

test("無角色、無遊樂中心、錢不足、亂數超界及不合法請求均安全拒絕",()=>{
  const db=setup({money:499});
  try{
    assert.throws(()=>open(db),/現金不足/);
    assert.throws(()=>open(db,{userId:3}),/建立角色/);
    assert.throws(()=>open(db,{boxKey:"fake"}),/不正確/);
    assert.throws(()=>open(db,{requestId:"short"}),/不正確/);
    assert.equal(rounds(db),0);
  }finally{db.close();}
  const ample=setup();
  try{
    for(const value of [-1,33,1.5,NaN,Infinity])
      assert.throws(()=>open(ample,{index:value}),/亂數/);
    assert.equal(rounds(ample),0);
    assert.equal(funds(ample).money,100000000);
  }finally{ample.close();}
  const missing=setup({building:false});
  try{
    assert.equal(state(missing).available,false);
    assert.throws(()=>open(missing),/沒有原版遊樂中心/);
  }finally{missing.close();}
});

test("一般背包25格到上限：在原版扣款／抽牌前拒絕，避免獎品遺失",()=>{
  const db=setup();
  try{
    for(let i=0;i<25;i++){
      const row=[...source.pools.copper[i].rawFields];
      row[30]=String(Math.floor(NOW/1000));
      row[31]="10";
      db.prepare([
        "INSERT INTO legacy_inventory_items(user_id,original_id,source_line,category,",
        "original_name,effect,durability,durability_unit,purchased_at,last_used_at,raw_fields_json)",
        "VALUES(1,'__web_treasure__',?,?,?, ?,?, '回',?,0,?)"
      ].join(" ")).run(3100000+i,row[0],row[1],row[9],10,Math.floor(NOW/1000),JSON.stringify(row));
    }
    assert.equal(state(db).inventorySlots,25);
    assert.throws(()=>open(db),/已滿/);
    assert.equal(rounds(db),0);
    assert.equal(funds(db).money,100000000);
  }finally{db.close();}
});

test("外部交易失敗會同時回滾道具、直接能力與現金；安全上限亦拒絕",()=>{
  const db=setup();
  try{
    db.exec("CREATE TRIGGER reject_round BEFORE INSERT ON arcade_treasure_rounds BEGIN SELECT RAISE(ABORT,'treasure blocked'); END;");
    assert.throws(()=>open(db),/treasure blocked/);
    assert.equal(inventory(db).length,0);
    assert.equal(funds(db).money,100000000);
    assert.equal(rounds(db),0);
    assert.throws(()=>open(db,{boxKey:"silver",index:1}),/treasure blocked/);
    assert.equal(JSON.parse(funds(db).stats_json).kokugo,20);
    db.exec("DROP TRIGGER reject_round");
    db.prepare("UPDATE characters SET money=? WHERE user_id=1").run(Number.MAX_SAFE_INTEGER);
    assert.throws(()=>open(db,{boxKey:"gold",index:0}),/安全範圍/);
    assert.equal(rounds(db),0);
  }finally{db.close();}
});

test("完整紀錄23筆但本人畫面20筆，外鍵刪帳不污染其他帳戶",()=>{
  const db=setup();
  try{
    for(let i=0;i<23;i++)
      open(db,{boxKey:"silver",index:1,
        now:NOW+i*300000,requestId:"phase61_history_"+String(i).padStart(4,"0")});
    assert.equal(rounds(db),23);
    assert.equal(state(db).history.length,20);
    assert.equal(state(db).history[0].playedAt,NOW+22*300000);
    assert.equal(state(db).history.at(-1).playedAt,NOW+3*300000);
    open(db,{userId:2});
    db.exec("DELETE FROM users WHERE id=1");
    assert.equal(rounds(db),1);
    assert.equal(state(db,2).history.length,1);
  }finally{db.close();}
});

 
// Original buy_otakara row-writing branches, with the actual selected pool row
// and the original 33-field decoder/encoder. No CGI login or RNG is simulated.
function originalTreasureRows(item,held,now){
  const lib=decodeLegacyText(readFileSync(new URL("../../town_lib.pl",import.meta.url)));
  const decoder=lib.match(/^sub syouhin_sprit\s*\{[\s\S]*?^\}/m)?.[0];
  const encoder=lib.match(/^sub syouhin_temp\s*\{[\s\S]*?^\}/m)?.[0];
  const start=original.indexOf("foreach (@my_item_list){\n\t\t&syouhin_sprit($_);\n#持っていた場合",original.indexOf("sub buy_otakara {"));
  const end=original.indexOf("#自分の購入物ファイルのログ更新",start);
  assert.ok(decoder&&encoder&&start>=0&&end>start);
  const block=original.slice(start,end);
  assert.ok(block.includes("$tanka*$nokotteru_taikyuu")&&block.includes("$syo_kounyuubi = time;"));
  const p='BEGIN { *CORE::GLOBAL::time=sub(){0+$ENV{"ORACLE_NOW"}}; }\n'+decoder+"\n"+encoder+
    '\nsub error { die $_[0]; } ($katta_syouhin,$katta_syubetu,$katta_taikyuu,$katta_nedan,$prize)=splice(@ARGV,0,5); '+
    '@kounyuu_hairetu=($prize); @my_item_list=@ARGV; @new_myitem_list=(); $motteru_flag=0; $my_item_suu=scalar @ARGV; $gift_item_suu=0; $syoyuu_gendosuu=25; $kounyu_gift_gendo=10; $item_kosuuseigen=5; $cashback_flag="off"; '+
    block+' print @new_myitem_list;';
  const line=f=>f.join("<>")+"<>\n";
  const result=execFileSync("perl",["-e",p,item.name,item.category,String(item.durability),String(item.price),line(item.rawFields),...held.map(line)],{
    encoding:"utf8",env:{...process.env,ORACLE_NOW:String(Math.floor(now/1000))}
  });
  return result.trimEnd().split("\n").map(s=>{
    assert.ok(s.endsWith("<>"));
    const f=s.slice(0,-2).split("<>");
    assert.equal(f.length,33);
    return f;
  });
}
test("原版寶箱真取得來源價：獎品標價非箱費、續抽舊價加權、本人普通估價及等待",()=>{
  const db=setup();
  try{
    const item=source.pools.special[0];
    assert.equal(item.name,"豪華クルージング");
    assert.equal(item.price,50000000);
    assert.equal(item.durability,3);
    const first=open(db,{boxKey:"special",requestId:"direct_treasure_first"});
    const row=inventory(db)[0],f=JSON.parse(row.raw_fields_json);
    const [perl]=originalTreasureRows(item,[],NOW);
    assert.equal(first.price,500000);
    assert.equal(f[31],"16666666");
    for(const i of [0,1,17,21,22,23,30,31])assert.equal(f[i],perl[i]);
    const expected=[...perl];expected[26]="0"; // existing Web empty last-use normalization
    assert.deepEqual(f,expected);
    assert.equal(projectPurchasedDirectSale(row,NOW+59999).status,"purchase-wait");
    const quote=projectPurchasedDirectSale(row,NOW+60000);
    assert.equal(quote.status,"sold");
    assert.equal(quote.price,49999998);
    assert.equal(quote.itemId,row.id);
    assert.equal(quote.sourceLine,row.source_line);
    assert.deepEqual(listPurchasedDirectSaleProjections(db,2,NOW+60000),[]);
    const nextAt=NOW+300000;
    const next=open(db,{boxKey:"special",requestId:"direct_treasure_again",now:nextAt});
    const after=inventory(db,1,nextAt)[0],nextFields=JSON.parse(after.raw_fields_json);
    const [perlNext]=originalTreasureRows(item,[perl],nextAt);
    const expectedNext=[...perlNext];expectedNext[26]="0";
    assert.deepEqual(nextFields,expectedNext);
    assert.equal(after.id,row.id);
    assert.equal(next.sourceLine,first.sourceLine);
    assert.equal(after.purchased_at,row.purchased_at);
    assert.equal(nextFields[21],"6");
    assert.equal(nextFields[31],String(Math.floor((16666666*3+50000000)/6)));
    assert.equal(projectPurchasedDirectSale(after,nextAt).price,99999996);
    assert.equal(funds(db).money,99000000);
    assert.equal(funds(db).bank,55555);
    assert.equal(rounds(db),2);
    assert.equal(open(db,{boxKey:"special",requestId:"direct_treasure_again",now:nextAt+1000}).replayed,true);
    assert.equal(rounds(db),2);
    assert.equal(funds(db).money,99000000);
  }finally{db.close();}
});
test("寶箱原版唯一日制獎品是金箱與特殊箱不可抽的末項，並非可玩入庫來源",()=>{
  const days=source.pools.special.filter(item=>item.unit==="日");
  assert.equal(days.length,1);
  assert.equal(days[0].name,"究極の純プラチナカー");
  assert.equal(days[0].effect,"万能,");
  assert.equal(source.pools.special.at(-1),days[0]);
  assert.equal(source.pools.gold.at(-1),days[0]);
  for(const box of TREASURE_BOXES)assert.ok(source.pools[box.key].slice(0,-1).every(item=>item.unit==="回"));
  const db=setup();
  try{
    for(const boxKey of ["gold","special"])assert.throws(()=>open(db,{boxKey,index:source.pools[boxKey].length-1}),/亂數/);
    assert.equal(rounds(db),0);
    assert.equal(inventory(db).length,0);
    assert.equal(funds(db).money,100000000);
  }finally{db.close();}
});

test("寶箱已提交回執與本人使用歷史保留身份，刪除後新獎品不重用舊行號",()=>{
  const db=setup();
  try{
    const first=open(db,{requestId:"treasure_identity_first"});
    const original=inventory(db)[0];
    const oldReceipt={...first,replayed:true};
    assert.equal(db.prepare("DELETE FROM legacy_inventory_items WHERE user_id=? AND source_line=?").run(1,first.sourceLine).changes,1);
    const before=funds(db).money;
    assert.deepEqual(open(db,{requestId:"treasure_identity_first",now:NOW+1000}),oldReceipt);
    assert.equal(inventory(db).length,0);
    assert.equal(funds(db).money,before);
    const next=open(db,{requestId:"treasure_identity_second",now:NOW+300000});
    const nextRow=inventory(db,1,NOW+300000)[0];
    assert.equal(next.sourceLine,first.sourceLine+1);
    assert.notEqual(nextRow.id,original.id);
    assert.equal(db.prepare("DELETE FROM legacy_inventory_items WHERE user_id=? AND source_line=?").run(1,next.sourceLine).changes,1);
    const other=open(db,{userId:2,requestId:"treasure_identity_other"});
    const history=db.prepare("INSERT INTO legacy_item_use_history(user_id,source_line,request_id,original_name,changes_json,used_at) VALUES(?,?,?,?,?,?)");
    history.run(1,5000000,"treasure_use_self","fixture","{}",NOW);
    history.run(2,8000000,"treasure_use_other","fixture","{}",NOW);
    const fundsBefore=funds(db).money;
    db.exec("CREATE TRIGGER reject_identity_round BEFORE INSERT ON arcade_treasure_rounds BEGIN SELECT RAISE(ABORT,'identity blocked'); END;");
    assert.throws(()=>open(db,{requestId:"treasure_identity_third",now:NOW+600000}),/identity blocked/);
    assert.equal(inventory(db,1,NOW+600000).length,0);
    assert.equal(funds(db).money,fundsBefore);
    assert.equal(rounds(db),3);
    db.exec("DROP TRIGGER reject_identity_round");
    const third=open(db,{requestId:"treasure_identity_third",now:NOW+600000});
    assert.equal(third.sourceLine,5000001);
    assert.notEqual(inventory(db,1,NOW+600000)[0].id,nextRow.id);
    assert.deepEqual(open(db,{requestId:"treasure_identity_first",now:NOW+601000}),oldReceipt);
    assert.equal(inventory(db,2,NOW+600000)[0].source_line,other.sourceLine);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
  }finally{db.close();}
});

test("普通持有物跨來源身份：寶箱保留本人已刪列、回滾、重開與重送",()=>{
  const dir=mkdtempSync(join(tmpdir(),"town-treasure-identity-"));
  const filename=join(dir,"treasure.sqlite");
  let db;
  try{
    db=setup({filename});
    const other=open(db,{userId:2,requestId:"treasure_cross_other"});
    const otherRow=inventory(db,2)[0];
    // Controlled previously acquired and removed rows, not a public cleanup API.
    const insert=db.prepare([
      "INSERT INTO legacy_inventory_items(user_id,original_id,source_line,category,original_name,",
      "effect,durability,durability_unit,purchased_at,last_used_at,raw_fields_json)",
      "VALUES(?,?,?,?,?,?,?,?,?,?,?)"
    ].join(" "));
    for(const [userId,line] of [[1,9000000],[2,10000000]]){
      insert.run(userId,"__web_retail__",line,otherRow.category,otherRow.original_name,
        otherRow.effect,otherRow.durability,otherRow.durability_unit,otherRow.purchased_at,
        otherRow.last_used_at,otherRow.raw_fields_json);
      assert.equal(db.prepare("DELETE FROM legacy_inventory_items WHERE user_id=? AND source_line=?").run(userId,line).changes,1);
      assert.equal(legacyInventorySeenLine(db,userId),line);
    }
    const snapshot=()=>Object.fromEntries(["characters","legacy_inventory_items","legacy_item_usage",
      "legacy_inventory_identity","arcade_treasure_rounds"].map(t=>[t,db.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()]));
    const before=snapshot();
    db.exec("CREATE TRIGGER reject_treasure_identity BEFORE INSERT ON arcade_treasure_rounds BEGIN SELECT RAISE(ABORT,'treasure identity fault'); END");
    assert.throws(()=>open(db,{requestId:"treasure_cross_self"}),/treasure identity fault/);
    assert.deepEqual(snapshot(),before);
    db.exec("DROP TRIGGER reject_treasure_identity");
    const result=open(db,{requestId:"treasure_cross_self"});
    assert.equal(result.sourceLine,9000001);
    assert.equal(result.price,500);
    assert.equal(funds(db).money,99999500);
    assert.equal(legacyInventorySeenLine(db,1),9000001);
    assert.equal(legacyInventorySeenLine(db,2),10000000);
    assert.equal(inventory(db,2)[0].source_line,other.sourceLine);
    const row=inventory(db)[0];
    assert.equal(row.source_line,result.sourceLine);
    assert.equal(JSON.parse(row.raw_fields_json)[31],String(Math.floor(source.pools.copper[0].price/source.pools.copper[0].durability)));
    const next=open(db,{requestId:"treasure_cross_stack",now:NOW+300000});
    assert.equal(next.sourceLine,result.sourceLine);
    assert.equal(inventory(db,1,NOW+300000)[0].durability,row.durability*2);
    assert.equal(legacyInventorySeenLine(db,1),9000001);
    const committed=snapshot();
    db.close();db=undefined;
    db=new DatabaseSync(filename);db.exec("PRAGMA foreign_keys=ON");
    assert.deepEqual(open(db,{requestId:"treasure_cross_self",now:NOW+301000}),{...result,replayed:true});
    assert.deepEqual(snapshot(),committed);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
  }finally{if(db)db.close();rmSync(dir,{recursive:true,force:true});}
});

test("普通出售接入真寶箱獎品：原標價f31、續抽原位、60秒、整列刪除及雙回執重送",()=>{
  const dir=mkdtempSync(join(tmpdir(),"town-treasure-direct-")),filename=join(dir,"sale.sqlite");
  let db;
  try{
    db=setup({filename});initBankTables(db);initInventoryDirectSaleTables(db);
    const item=source.pools.special[0];
    assert.equal(item.name,"豪華クルージング");assert.equal(item.effect,"無");
    const firstArgs={boxKey:"special",requestId:"treasure_direct_tx_first"};
    const first=open(db,firstArgs);
    const row=inventory(db)[0];
    assert.equal(row.original_id,TREASURE_ORIGIN);
    assert.equal(JSON.parse(row.raw_fields_json)[31],"16666666");
    assert.deepEqual(readLegacyMonoOrder(db,1),[row.id]);
    const args={itemId:row.id,sourceLine:row.source_line,name:row.original_name,category:row.category,
      requestId:"treasure_direct_tx_sale",day:"2026-11-22",now:NOW+60000};
    const tables=["characters","legacy_inventory_items","legacy_item_usage","legacy_mono_order",
      "legacy_inventory_identity","arcade_treasure_rounds","inventory_direct_sales",
      "bank_accounts","bank_tax_state","bank_tax_assessments","bank_ledger","sqlite_sequence"];
    const snapshot=()=>Object.fromEntries(tables.map(t=>[t,db.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()]));
    const before=snapshot();
    assert.throws(()=>sellOrdinaryInventoryCandidate(db,1,{...args,now:NOW+59999}),/purchase-wait/);
    assert.deepEqual(snapshot(),before);
    const other=open(db,{userId:2,boxKey:"special",requestId:"treasure_direct_tx_other"});
    const otherRow=inventory(db,2)[0];
    assert.notEqual(otherRow.id,row.id);
    const later=NOW+300000;
    const secondArgs={boxKey:"special",requestId:"treasure_direct_tx_second",now:later};
    const second=open(db,secondArgs);
    const stacked=inventory(db,1,later)[0];
    assert.equal(second.sourceLine,first.sourceLine);
    assert.equal(stacked.id,row.id);
    assert.equal(stacked.purchased_at,row.purchased_at);
    assert.equal(stacked.durability,6);
    const [perl]=originalTreasureRows(item,[],NOW);
    const [perlNext]=originalTreasureRows(item,[perl],later);
    const expected=[...perlNext];expected[26]="0";
    assert.deepEqual(JSON.parse(stacked.raw_fields_json),expected);
    assert.equal(expected[31],"16666666");
    assert.equal(projectPurchasedDirectSale(stacked,later).price,99999996);
    assert.deepEqual(readLegacyMonoOrder(db,1),[row.id]);
    const saleArgs={...args,now:later};
    const prior=snapshot(),seen=legacyInventorySeenLine(db,1);
    assert.throws(()=>sellOrdinaryInventoryCandidate(db,2,saleArgs),/not-found/);
    assert.deepEqual(snapshot(),prior);
    db.exec("CREATE TRIGGER reject_treasure_direct BEFORE INSERT ON inventory_direct_sales BEGIN SELECT RAISE(ABORT,'treasure sale receipt fault'); END");
    assert.throws(()=>sellOrdinaryInventoryCandidate(db,1,saleArgs),/treasure sale receipt fault/);
    assert.deepEqual(snapshot(),prior);
    db.exec("DROP TRIGGER reject_treasure_direct");
    const result=sellOrdinaryInventoryCandidate(db,1,saleArgs);
    assert.deepEqual(result,{itemId:row.id,sourceLine:row.source_line,name:row.original_name,category:row.category,amount:99999996,replayed:false});
    assert.deepEqual(inventory(db,1,later),[]);
    assert.deepEqual(readLegacyMonoOrder(db,1),[]);
    assert.equal(legacyInventorySeenLine(db,1),seen);
    assert.equal(funds(db).money,198999996);
    assert.equal(funds(db).bank,55555);
    assert.equal(funds(db,2).money,99500000);
    assert.equal(inventory(db,2,later)[0].id,otherRow.id);
    assert.equal(inventory(db,2,later)[0].source_line,other.sourceLine);
    assert.deepEqual(snapshot().arcade_treasure_rounds,prior.arcade_treasure_rounds);
    const committed=snapshot();
    db.close();db=undefined;db=new DatabaseSync(filename);db.exec("PRAGMA foreign_keys=ON");
    initInventoryDirectSaleTables(db);
    assert.deepEqual(open(db,firstArgs),{...first,replayed:true});
    assert.deepEqual(open(db,secondArgs),{...second,replayed:true});
    assert.deepEqual(sellOrdinaryInventoryCandidate(db,1,saleArgs),{...result,replayed:true});
    assert.throws(()=>sellOrdinaryInventoryCandidate(db,1,{...saleArgs,requestId:"treasure_direct_tx_again"}),/not-found/);
    assert.deepEqual(snapshot(),committed);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
  }finally{if(db)db.close();rmSync(dir,{recursive:true,force:true});}
});
