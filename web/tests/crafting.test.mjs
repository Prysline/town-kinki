import {createCraftingRoutes} from "../src/routes/crafting.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync,mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {legacyInventorySeenLine} from "../src/legacy-inventory-identity.mjs";
import {projectPurchasedDirectSale} from "../src/inventory-direct-sale-retail.mjs";
import {DatabaseSync} from "node:sqlite";
import {decodeLegacyText} from "../src/engine.mjs";
import {initTownMapTable,storeTownMap} from "../src/town-storage.mjs";
import {
  parseOriginalCrafting,initCraftingTables,craftItem,craftingOverview,
  CRAFTING_ITEM_ORIGIN,CRAFTING_STACK_LIMIT
} from "../src/crafting.mjs";

const recipes=parseOriginalCrafting(
  decodeLegacyText(readFileSync(new URL("../../dat_dir/gousei.cgi",import.meta.url)))
);
const goods=decodeLegacyText(readFileSync(new URL("../../dat_dir/syouhin.cgi",import.meta.url)))
  .split(/\r?\n/).filter(Boolean).map(line=>{
    const raw=line.split("<>");
    if(raw.length===34&&raw[33]==="")raw.pop();
    return raw;
  }).filter(x=>x.length===33);
const now=Date.parse("2026-11-21T10:00:00Z");
let lineSequence=1000;
function setup({building=true,filename=":memory:"}={}){
  const db=new DatabaseSync(filename);
  db.exec([
    "PRAGMA foreign_keys=ON;",
    "CREATE TABLE users(id INTEGER PRIMARY KEY);",
    "CREATE TABLE characters(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,",
    "town_id INTEGER NOT NULL,money INTEGER NOT NULL);",
    "INSERT INTO users(id) VALUES(1),(2);",
    "INSERT INTO characters(user_id,town_id,money) VALUES(1,0,50000),(2,0,10000);"
  ].join(" "));
  initTownMapTable(db);
  const tiles=Array(192).fill("");
  if(building)tiles[0]="合成";
  storeTownMap(db,0,{tiles},"web-edited");
  initCraftingTables(db);
  return db;
}
function seed(db,name,amount=1,userId=1,{origin="__web_retail__",category}={}){
  const original=goods.find(x=>x[1]===name&&(!category||x[0]===category));
  if(!original)throw new Error("缺少真實原版材料："+name);
  const raw=[...original];
  raw[21]=String(amount);raw[22]="回";raw[30]=String(Math.floor(now/1000));
  const sourceLine=++lineSequence;
  db.prepare([
    "INSERT INTO legacy_inventory_items(user_id,original_id,source_line,category,original_name,",
    "effect,durability,durability_unit,purchased_at,last_used_at,raw_fields_json)",
    "VALUES(?,?,?,?,?,?,?,?,?,?,?)"
  ].join(" ")).run(userId,origin,sourceLine,raw[0],raw[1],raw[9],amount,
    "回",Math.floor(now/1000),0,JSON.stringify(raw));
  return sourceLine;
}
function remaining(db,line,userId=1){
  const row=db.prepare([
    "SELECT i.durability,u.remaining FROM legacy_inventory_items i",
    "LEFT JOIN legacy_item_usage u ON u.user_id=i.user_id AND u.source_line=i.source_line",
    "WHERE i.user_id=? AND i.source_line=?"
  ].join(" ")).get(userId,line);
  return row?.remaining??row?.durability??null;
}
function make(db,name,quantity=1,id="phase54_craft_0001",userId=1){
  const recipe=recipes.find(r=>r.name===name);
  return craftItem(db,userId,recipes,{
    recipeKey:recipe.key,quantity,requestId:id,now
  });
}
function crafted(db,name){
  return db.prepare(
    "SELECT * FROM legacy_inventory_items WHERE original_id=? AND original_name=?"
  ).get(CRAFTING_ITEM_ORIGIN,name);
}

test("原始 gousei.cgi 確實有 12 種、2～3 材料、真實耐久；特殊冒號不靜默改資料",()=>{
  assert.equal(recipes.length,12);
  assert.equal(new Set(recipes.map(x=>x.name)).size,12);
  assert.equal(recipes.every(x=>x.rawFields.length===33&&x.unit==="回"),true);
  assert.equal(recipes[0].name,"アイスコーヒー");
  assert.equal(recipes[0].durability,1);
  assert.deepEqual(recipes[0].ingredients,[
    {name:"冷蔵庫",quantity:1},{name:"コーヒー",quantity:1}
  ]);
  const cream=recipes.find(x=>x.name==="アイスクリーム");
  assert.equal(cream.sourceAnomaly,true);
  assert.deepEqual(cream.ingredients,[
    {name:"冷蔵庫",quantity:1},{name:"ミルク",quantity:2}
  ]);
  assert.equal(recipes.find(x=>x.name==="健康汁").durability,5);
  assert.equal(recipes.find(x=>x.name==="万能おばちゃんロボット1号").ingredients.length,3);
  assert.equal(CRAFTING_STACK_LIMIT,5);
  assert.throws(()=>parseOriginalCrafting("ドリンク<>亂造品<>"),/33 欄/);
});

test("兩種材料實際扣回數、兩組原版成品入庫，零費用與防重送",()=>{
  const db=setup();
  try{
    const fridge=seed(db,"冷蔵庫",3),coffee=seed(db,"コーヒー",4);
    const originalCash=db.prepare("SELECT money FROM characters WHERE user_id=1").get().money;
    const before=craftingOverview(db,1,recipes);
    const product=before.recipes.find(x=>x.name==="アイスコーヒー");
    assert.equal(before.available,true);
    assert.equal(product.maxBatches,3);
    assert.equal(product.ingredients[1].owned,4);
    const made=make(db,"アイスコーヒー",2);
    assert.equal(made.replayed,false);
    assert.equal(made.quantity,2);
    assert.equal(made.addedDurability,2);
    assert.equal(made.fee,0);
    assert.ok(made.sourceLine>=8000000);
    assert.equal(remaining(db,fridge),1);
    assert.equal(remaining(db,coffee),2);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=1").get().money,originalCash);
    assert.equal(crafted(db,"アイスコーヒー").durability,2);
    const raw=JSON.parse(crafted(db,"アイスコーヒー").raw_fields_json);
    assert.equal(raw.length,33);
    assert.equal(raw[1],"アイスコーヒー");
    assert.equal(raw[21],"2");
    assert.equal(raw[30],String(Math.floor(now/1000)));
    assert.equal(make(db,"アイスコーヒー",2).replayed,true);
    assert.equal(remaining(db,fridge),1);
    assert.equal(craftingOverview(db,1,recipes).history.length,1);
    assert.throws(()=>make(db,"アイスコーヒー",1),/相同合成識別碼/);
  }finally{db.close();}
});

test("三種材料、分批多來源扣除與同成品堆疊上限",()=>{
  const db=setup();
  try{
    const pot=seed(db,"ポット",3);
    const a=seed(db,"コーヒー",1),b=seed(db,"コーヒー",2);
    const milk=seed(db,"ミルク",4);
    assert.equal(craftingOverview(db,1,recipes).recipes.find(x=>x.name==="ミルクコーヒー").maxBatches,3);
    const first=make(db,"ミルクコーヒー",2,"phase54_coffee_first");
    assert.equal(first.merged,false);
    assert.equal(remaining(db,pot),1);
    assert.equal(remaining(db,a),0);
    assert.equal(remaining(db,b),1);
    assert.equal(remaining(db,milk),2);
    const second=make(db,"ミルクコーヒー",1,"phase54_coffee_second");
    assert.equal(second.merged,true);
    assert.equal(second.sourceLine,first.sourceLine);
    assert.equal(crafted(db,"ミルクコーヒー").durability,3);
    assert.equal(remaining(db,pot),0);
    assert.throws(()=>make(db,"ミルクコーヒー",1,"phase54_coffee_third"),/不足/);
  }finally{db.close();}
});

test("成品能再作為另一種原版合成的材料，實際消耗先前產出的耐久",()=>{
  const db=setup();
  try{
    seed(db,"冷蔵庫",1);
    seed(db,"ミルク",2);
    const ice=make(db,"アイスクリーム",1,"phase54_ice_001");
    assert.equal(ice.addedDurability,1);
    seed(db,"クロワッサン",1);
    seed(db,"シロップ",1);
    const dessert=make(db,"シロノワール",1,"phase54_shiro_001");
    assert.equal(dessert.addedDurability,1);
    assert.equal(remaining(db,ice.sourceLine),0);
    assert.equal(crafted(db,"シロノワール").category,"ファーストフード");
    assert.equal(crafted(db,"シロノワール").durability,1);
  }finally{db.close();}
});

test("原版成品最多五組，不可用額外堆疊繞過上限",()=>{
  const db=setup();
  try{
    seed(db,"ポット",6);seed(db,"コーヒー",6);
    const first=make(db,"ホットコーヒー",5,"phase54_max_five");
    assert.equal(first.addedDurability,5);
    assert.equal(craftingOverview(db,1,recipes).recipes.find(x=>x.name==="ホットコーヒー").maxBatches,0);
    assert.throws(()=>make(db,"ホットコーヒー",1,"phase54_sixth"),/五份/);
    assert.equal(crafted(db,"ホットコーヒー").durability,5);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM crafting_transactions").get().n,1);
  }finally{db.close();}
});

test("無合成屋、沒有材料、他人材料及不合法輸入一律拒絕",()=>{
  const db=setup({building:false});
  try{
    seed(db,"冷蔵庫",1);seed(db,"コーヒー",1);
    assert.equal(craftingOverview(db,1,recipes).available,false);
    assert.equal(craftingOverview(db,1,recipes).recipes[0].maxBatches,0);
    assert.throws(()=>make(db,"アイスコーヒー"),/沒有原版合成屋/);
    assert.equal(crafted(db,"アイスコーヒー"),undefined);
  }finally{db.close();}
  const own=setup();
  try{
    const fridge=seed(own,"冷蔵庫",1),coffee=seed(own,"コーヒー",1);
    assert.throws(()=>make(own,"アイスコーヒー",1,"phase54_cross_user",2),/不足/);
    assert.equal(remaining(own,fridge),1);
    assert.equal(remaining(own,coffee),1);
    assert.throws(()=>craftItem(own,1,recipes,{recipeKey:"fake",quantity:1,
      requestId:"phase54_invalid_recipe",now}),/不是原版合成配方/);
    assert.throws(()=>make(own,"アイスコーヒー",0,"phase54_invalid_count"),/格式/);
    assert.throws(()=>make(own,"アイスコーヒー",1,"short"),/格式/);
  }finally{own.close();}
});

test("原始物品33欄毀損不得被消耗；成品或交易紀錄失敗須整筆回滾",()=>{
  const db=setup();
  try{
    const fridge=seed(db,"冷蔵庫",1),coffee=seed(db,"コーヒー",1);
    db.prepare("UPDATE legacy_inventory_items SET raw_fields_json='[]' WHERE source_line=?").run(coffee);
    assert.throws(()=>make(db,"アイスコーヒー",1,"phase54_bad_source"),/33 欄/);
    assert.equal(remaining(db,fridge),1);
    assert.equal(remaining(db,coffee),1);
    db.prepare("UPDATE legacy_inventory_items SET raw_fields_json=? WHERE source_line=?")
      .run(JSON.stringify(goods.find(x=>x[1]==="コーヒー")),coffee);
    // 模擬紀錄寫入失敗：材料扣減與成品入庫不得只完成其中一半。
    db.exec("CREATE TRIGGER stop_craft BEFORE INSERT ON crafting_transactions BEGIN SELECT RAISE(ABORT,'history rejected'); END;");
    assert.throws(()=>make(db,"アイスコーヒー",1,"phase54_rollback"),/history rejected/);
    assert.equal(remaining(db,fridge),1);
    assert.equal(remaining(db,coffee),1);
    assert.equal(crafted(db,"アイスコーヒー"),undefined);
    db.exec("DROP TRIGGER stop_craft");
    assert.equal(make(db,"アイスコーヒー",1,"phase54_rollback").replayed,false);
    assert.equal(remaining(db,fridge),0);
  }finally{db.close();}
});

test("角色刪除後合成交易與本人材料隨外鍵清理，其他玩家不受影響",()=>{
  const db=setup();
  try{
    seed(db,"冷蔵庫",1);
    seed(db,"コーヒー",1);
    seed(db,"ポット",1,2);
    make(db,"アイスコーヒー");
    db.prepare("DELETE FROM users WHERE id=1").run();
    assert.equal(db.prepare("SELECT COUNT(*) n FROM crafting_transactions").get().n,0);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM legacy_inventory_items WHERE user_id=1").get().n,0);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM legacy_inventory_items WHERE user_id=2").get().n,1);
  }finally{db.close();}
});

// Real SQLite; response and snapshot are controlled adapters, not a live HTTP test.
test("M2 crafting handler preserves debit, replay, rejection and snapshot order",()=>{
  const db=setup();
  try{
    const fridge=seed(db,"冷蔵庫",2),coffee=seed(db,"コーヒー",2);
    const recipe=recipes.find(r=>r.name==="アイスコーヒー");
    let snapshots=0;
    class HttpError extends Error{constructor(status,message){super(message);this.status=status;}}
    const {handleCraftingMake}=createCraftingRoutes({db,craftingCatalog:recipes,gameNow:()=>now,
      snapshot:user=>{assert.equal(user.id,1);snapshots++;return {remaining:remaining(db,coffee)};},
      sendJson:(res,status,value)=>({status,value}),HttpError});
    const data={recipeKey:recipe.key,quantity:1,requestId:"m2_craft_route_0001"};
    const made=handleCraftingMake(null,{id:1},data);
    assert.equal(made.status,200);
    assert.equal(made.value.remaining,1);
    assert.equal(remaining(db,fridge),1);
    assert.equal(made.value.craftingResult.fee,0);
    assert.equal(made.value.craftingResult.addedDurability,1);
    assert.equal(handleCraftingMake(null,{id:1},data).value.craftingResult.replayed,true);
    assert.equal(remaining(db,coffee),1);
    assert.equal(remaining(db,fridge),1);
    assert.throws(()=>handleCraftingMake(null,{id:1},{...data,quantity:2,requestId:"m2_craft_route_0002"}),e=>e.status===400);
    assert.equal(snapshots,2);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM crafting_transactions").get().n,1);
    assert.equal(remaining(db,coffee),1);
    assert.equal(remaining(db,fridge),1);
  }finally{db.close();}
});

 
test("原版十二種合成成品沒有正額 f31；真合成不能把 f17 或材料費當普通出售價格",()=>{
  assert.equal(recipes.length,12);
  assert.ok(recipes.every(r=>r.rawFields[31]===""||r.rawFields[31]==="0"));
  assert.deepEqual(recipes.filter(r=>r.category==="ドリンク"&&r.rawFields[31]==="0").map(r=>r.name),["アイスコーヒー","ホットコーヒー","焙煎アイスコーヒー","焙煎ホットコーヒー","ミルクコーヒー"]);
  const db=setup();
  try{
    seed(db,"冷蔵庫",1);seed(db,"コーヒー",1);
    const cash=db.prepare("SELECT money FROM characters WHERE user_id=1").get().money;
    make(db,"アイスコーヒー",1,"direct_craft_zero");
    const row=crafted(db,"アイスコーヒー"),raw=JSON.parse(row.raw_fields_json);
    assert.equal(raw[17],"200");
    assert.equal(raw[31],"0");
    assert.equal(projectPurchasedDirectSale(row,now+59999).status,"purchase-wait");
    assert.equal(projectPurchasedDirectSale(row,now+60000).price,0);
    for(const invalid of ["","1","200"]){
      const altered=[...raw];altered[31]=invalid;
      assert.equal(projectPurchasedDirectSale({...row,raw_fields_json:JSON.stringify(altered)},now+60000),null);
    }
    // Preserve the five drink assertions above; the only additional reviewed
    // zero-price recipe is frozen gousei.cgi food ice cream (meal gate is
    // separately exercised by the real form transaction in retail.test.mjs).
    const ice=recipes.find(r=>r.category==="食料品"&&r.name==="アイスクリーム");
    assert.ok(ice);
    assert.equal(ice.rawFields[31],"0");
    assert.equal(ice.rawFields[17],"200");
    const iceFields=[...ice.rawFields];iceFields[21]="1";iceFields[30]=String(now/1000);
    const iceRow={...row,category:ice.category,original_name:ice.name,
      effect:iceFields[9],durability:1,raw_fields_json:JSON.stringify(iceFields)};
    assert.equal(projectPurchasedDirectSale(iceRow,now+59999).status,"purchase-wait");
    assert.equal(projectPurchasedDirectSale(iceRow,now+60000).price,0);
    for(const invalid of ["","1","200"]){
      const altered=[...iceFields];altered[31]=invalid;
      assert.equal(projectPurchasedDirectSale({...iceRow,raw_fields_json:JSON.stringify(altered)},now+60000),null);
    }
    // All other recipes still fail closed, including blank prices.
    const excluded=recipes.filter(r=>!(r.category==="ドリンク"&&r.rawFields[31]==="0")&&r!==ice);
    assert.equal(excluded.length,6);
    for(const recipe of excluded){
      const candidate=[...recipe.rawFields];candidate[21]="1";candidate[30]=String(now/1000);
      assert.equal(projectPurchasedDirectSale({...row,category:recipe.category,original_name:recipe.name,
        effect:candidate[9],durability:1,raw_fields_json:JSON.stringify(candidate)},now+60000),null);
    }
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=1").get().money,cash);
  }finally{db.close();}
});

test("crafting output identity is not recycled after controlled removal; own receipts and usage history remain distinct",()=>{
  const db=setup();
  try{
    const fridge=seed(db,"冷蔵庫",4),coffee=seed(db,"コーヒー",4);
    const first=make(db,"アイスコーヒー",1,"craft_identity_first");
    const firstRow=crafted(db,"アイスコーヒー");
    const firstReceipt=db.prepare("SELECT * FROM crafting_transactions WHERE user_id=1 AND request_id=?").get("craft_identity_first");
    // Controlled deletion models a future cleanup; not a public item operation.
    db.prepare("DELETE FROM legacy_inventory_items WHERE user_id=1 AND id=?").run(firstRow.id);
    assert.deepEqual(make(db,"アイスコーヒー",1,"craft_identity_first"),{...first,replayed:true});
    assert.equal(crafted(db,"アイスコーヒー"),undefined);
    assert.equal(remaining(db,fridge),3);
    const second=make(db,"アイスコーヒー",1,"craft_identity_second");
    const secondRow=crafted(db,"アイスコーヒー");
    assert.equal(second.sourceLine,first.sourceLine+1);
    assert.notEqual(secondRow.id,firstRow.id);
    db.prepare("DELETE FROM legacy_inventory_items WHERE user_id=1 AND id=?").run(secondRow.id);
    // Explicit historical-use fixtures, not a claim of a real item-use execution.
    const insertHistory=db.prepare("INSERT INTO legacy_item_use_history(user_id,source_line,request_id,original_name,changes_json,used_at) VALUES(?,?,?,?,?,?)");
    const ownHistoryLine=second.sourceLine+7;
    insertHistory.run(1,ownHistoryLine,"craft_fixture_use_1","過去の品","[]",now);
    insertHistory.run(2,ownHistoryLine+500,"craft_fixture_use_2","別の品","[]",now);
    seed(db,"冷蔵庫",1,2);seed(db,"コーヒー",1,2);
    const other=make(db,"アイスコーヒー",1,"craft_identity_other",2);
    assert.equal(other.sourceLine,ownHistoryLine+501);
    const otherRow=db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=2 AND source_line=?").get(other.sourceLine);
    db.exec("CREATE TRIGGER identity_stop_craft BEFORE INSERT ON crafting_transactions WHEN NEW.user_id=1 BEGIN SELECT RAISE(ABORT,'identity history rejected'); END;");
    assert.throws(()=>make(db,"アイスコーヒー",1,"craft_identity_third"),/identity history rejected/);
    assert.equal(remaining(db,fridge),2);
    assert.equal(remaining(db,coffee),2);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM legacy_inventory_items WHERE user_id=1 AND original_id=?").get(CRAFTING_ITEM_ORIGIN).n,0);
    db.exec("DROP TRIGGER identity_stop_craft");
    const third=make(db,"アイスコーヒー",1,"craft_identity_third");
    assert.equal(third.sourceLine,ownHistoryLine+1);
    assert.equal(remaining(db,fridge),1);
    assert.equal(remaining(db,coffee),1);
    assert.deepEqual(db.prepare("SELECT * FROM crafting_transactions WHERE user_id=1 AND request_id=?").get("craft_identity_first"),firstReceipt);
    assert.deepEqual(db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=2 AND source_line=?").get(other.sourceLine),otherRow);
    assert.equal(db.prepare("PRAGMA foreign_key_check").all().length,0);
  }finally{db.close();}
});

test("普通持有物跨來源身份：合成保留本人已刪列、回滾、重開及重送",()=>{
  const dir=mkdtempSync(join(tmpdir(),"town-craft-identity-"));
  const filename=join(dir,"craft.sqlite");
  let db;
  try{
    db=setup({filename});
    // Controlled prior acquisition/removal, not a public cleanup operation.
    for(const [userId,sourceLine] of [[1,9000000],[2,10000000]]){
      const line=seed(db,"冷蔵庫",1,userId,{origin:"__web_coupon__"});
      db.prepare("UPDATE legacy_inventory_items SET source_line=? WHERE user_id=? AND source_line=?").run(sourceLine,userId,line);
      assert.equal(db.prepare("DELETE FROM legacy_inventory_items WHERE user_id=? AND source_line=?").run(userId,sourceLine).changes,1);
      assert.equal(legacyInventorySeenLine(db,userId),sourceLine);
    }
    const fridge=seed(db,"冷蔵庫",2),coffee=seed(db,"コーヒー",2);
    const snapshot=()=>Object.fromEntries(["characters","legacy_inventory_items","legacy_item_usage","legacy_inventory_identity","crafting_transactions"].map(t=>[t,db.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()]));
    const before=snapshot();
    db.exec("CREATE TRIGGER reject_craft_identity BEFORE INSERT ON crafting_transactions BEGIN SELECT RAISE(ABORT,'craft identity fault'); END");
    assert.throws(()=>make(db,"アイスコーヒー",1,"craft_cross_origin"),/craft identity fault/);
    assert.deepEqual(snapshot(),before);
    db.exec("DROP TRIGGER reject_craft_identity");
    const result=make(db,"アイスコーヒー",1,"craft_cross_origin");
    assert.equal(result.sourceLine,9000001);
    assert.equal(remaining(db,fridge),1);
    assert.equal(remaining(db,coffee),1);
    assert.equal(legacyInventorySeenLine(db,1),9000001);
    assert.equal(legacyInventorySeenLine(db,2),10000000);
    const row=crafted(db,"アイスコーヒー");
    assert.equal(row.source_line,result.sourceLine);
    assert.equal(row.durability,result.addedDurability);
    assert.ok(["","0"].includes(JSON.parse(row.raw_fields_json)[31]));
    const committed=snapshot();
    db.close();db=undefined;
    db=new DatabaseSync(filename);db.exec("PRAGMA foreign_keys=ON");
    const replay=make(db,"アイスコーヒー",1,"craft_cross_origin");
    assert.equal(replay.sourceLine,result.sourceLine);
    assert.equal(replay.replayed,true);
    assert.deepEqual(snapshot(),committed);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
  }finally{if(db)db.close();rmSync(dir,{recursive:true,force:true});}
});
