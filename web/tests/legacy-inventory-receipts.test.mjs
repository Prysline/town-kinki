import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {initLegacyItemUseTables} from "../src/legacy-item-use.mjs";
import {initRetailTables} from "../src/retail.mjs";
import {initPlayerStoreTables} from "../src/player-store.mjs";
import {initGiftTables} from "../src/gift-shop.mjs";
import {initCouponRedemptionTables} from "../src/coupon-redemption.mjs";
import {initCraftingTables} from "../src/crafting.mjs";
import {initTreasureTables} from "../src/arcade-treasure.mjs";
import {initFishingTables} from "../src/fishing.mjs";
import {initRecycleTables} from "../src/recycle.mjs";
import {initRoadTravelTables} from "../src/road-travel.mjs";
import {initArenaTables} from "../src/b-league.mjs";
import {initOsakaTables} from "../src/osaka-challenge.mjs";
import {initCharacterEvents} from "../src/events.mjs";
import {legacyInventorySeenLine,reserveLegacyInventoryReceiptHistory} from "../src/legacy-inventory-identity.mjs";
import {readLegacyMonoOrder} from "../src/legacy-mono-order.mjs";

test("舊保存的各來源真實回執 schema 僅保留明示行號，買方／收件引用／本人及跨帳刪除、重開、回滾分離",()=>{
  const dir=mkdtempSync(join(tmpdir(),"town-identity-receipts-"));
  const file=join(dir,"save.sqlite");
  let db=new DatabaseSync(file);
  const init=()=>{
    db.exec("PRAGMA foreign_keys=ON");
    for(const fn of [initLegacyItemUseTables,initRetailTables,initPlayerStoreTables,initGiftTables,
      initCouponRedemptionTables,initCraftingTables,initTreasureTables,initFishingTables,
      initRecycleTables,initRoadTravelTables,initArenaTables,initOsakaTables,initCharacterEvents])fn(db);
  };
  try{
    db.exec("CREATE TABLE users(id INTEGER PRIMARY KEY)");
    for(let id=1;id<=27;id++)db.prepare("INSERT INTO users VALUES(?)").run(id);
    init();
    // Explicit old-save fixtures, not simulated live receipts or player acceptance.
    // Each field has a separate owner so another larger value cannot mask omission.
    const expected=new Map();
    const add=(id,line)=>{expected.set(id,line);return line;};
    const run=(sql,...args)=>db.prepare(sql).run(...args);
    run("INSERT INTO legacy_item_use_history(user_id,source_line,request_id,original_name,changes_json,used_at) VALUES(?,?, 'use_old','item','{}',1)",1,add(1,1001));
    const retail="INSERT INTO retail_purchases(user_id,shop,sku,name,paid,source_line,request_id,created_at,payment,card_source_line) VALUES(?,'depart1','sku','item',1,?,'retail_old',1,?,?)";
    run(retail,2,add(2,2002),"cash",null);
    run(retail,3,3,"bank",add(3,3003));
    const store="INSERT INTO player_shop_sales(buyer_user_id,seller_user_id,house_id,sku,name,quantity,paid,payment,card_source_line,source_line,cashback,request_id,created_at) VALUES(?,26,1,'sku','item',1,1,?,?,?,0,'store_old',1)";
    run(store,4,"cash",null,add(4,4004));
    run(store,5,"bank",add(5,5005),5);
    const gift="INSERT INTO gift_events(user_id,request_id,action,source_line,quantity,recipient_user_id,result_source_line,fee,name,created_at) VALUES(?,?,?,?,1,?,?,0,'gift',1)";
    run(gift,6,"convert_old","convert",add(6,6006),null,6);
    run(gift,7,"convert_old","convert",7,null,add(7,7007));
    run(gift,8,"send_old","send",add(8,8008),9,add(9,9009));
    run(gift,26,"missing_recipient","send",26,99,99999999);
    run("INSERT INTO coupon_redemptions(user_id,request_id,source_index,original_name,coupon_cost,source_line,created_at) VALUES(?,'coupon_old',1,'item',1,?,1)",10,add(10,10010));
    run("INSERT INTO crafting_transactions(user_id,request_id,recipe_key,quantity,source_line,result_json,created_at) VALUES(?,'craft_old','recipe',1,?,'{}',1)",11,add(11,11011));
    run("INSERT INTO arcade_treasure_rounds(user_id,request_id,box_key,item_id,item_name,price,kind,reward_cash,inventory_source_line,effects_json,played_at) VALUES(?,'treasure_old','gold','id','item',1,'inventory',0,?,'{}',1)",12,add(12,12012));
    const fish="INSERT INTO fishing_transactions(user_id,request_id,action,source_line,result_json,created_at) VALUES(?,?,?,?,?,1)";
    run(fish,13,"fish_old","sell",add(13,13013),"{}");
    run(fish,14,"fish_old","buy",null,JSON.stringify({sourceLine:add(14,14014),paid:999999999}));
    run(fish,15,"fish_old","cast",15,JSON.stringify({catchSourceLine:add(15,15015)}));
    run(fish,16,"fish_old","cast",add(16,16016),JSON.stringify({catchSourceLine:null}));
    run("INSERT INTO recycle_transactions(user_id,request_id,action,listing_id,source_line,name,amount,created_at) VALUES(?,'recycle_old','buy',999999999,?,'item',1,1)",17,add(17,17017));
    run("INSERT INTO recycle_listings(seller_user_id,source_line,category,name,quantity,unit,unit_price,sale_price,raw_fields_json,created_at,status) VALUES(?,?,'日用品','item',1,'回',1,1,'[]',1,'sold')",18,add(18,18018));
    run("INSERT INTO arcade_road_trips(user_id,request_id,from_town,to_town,vehicle_source_line,vehicle_name,travel_seconds,started_at,arrival_at,accident,exercise_json,completed_at) VALUES(?,'road_old',0,1,?,'車',5,1,6,0,'[]',6)",19,add(19,19019));
    run("INSERT INTO b_league_battles(user_id,request_id,rank,created_at,result_json) VALUES(?,'battle_old','A',1,?)",20,JSON.stringify({reward:{granted:true,sourceLine:add(20,20020)},gear:{id:999999999}}));
    run("INSERT INTO osaka_battles(user_id,request_id,mode,played_at,result_json) VALUES(?,'osaka_old','week',1,?)",21,JSON.stringify({reward:{granted:true,blocked:true,sourceLine:add(21,21021)}}));
    const event="INSERT INTO character_events(user_id,day,event_key,original_id,old_health_index,new_health_index,created_at,effects_json) VALUES(?,'2026-01-01','event',38,50,50,1,?)";
    run(event,22,JSON.stringify({item:{sourceLine:add(22,22022)}}));
    run(event,27,JSON.stringify({extraItem:{sourceLine:add(27,27027)}}));
    run(event,23,JSON.stringify({items:[{sourceLine:add(23,23023)},null,"bad",{sourceLine:"99999999"},{sourceLine:1.5}]}));
    run(event,24,JSON.stringify({santaFightItem:{items:[{sourceLine:add(24,24024)}]}}));
    run(event,25,JSON.stringify({riverItem:{items:[{sourceLine:add(25,25025)}]}}));
    run(fish,26,"bad_json","buy",null,"not JSON");
    run(fish,26,"bad_type","buy",null,JSON.stringify({sourceLine:true,price:999999999}));
    run(fish,26,"bad_range","buy",null,JSON.stringify({sourceLine:9007199254740992}));
    // Counterparty account has only its own sent line, not buyers' output/card
    // or the absent recipient's line. The sender retains numeric reference 99.
    expected.set(26,26);
    const tables=["legacy_item_use_history","retail_purchases","player_shop_sales","gift_events",
      "coupon_redemptions","crafting_transactions","arcade_treasure_rounds","fishing_transactions",
      "recycle_transactions","recycle_listings","arcade_road_trips","b_league_battles","osaka_battles","character_events"];
    const receipts=()=>tables.map(t=>db.prepare("SELECT * FROM "+t+" ORDER BY id").all());
    const before=receipts();
    db.exec("BEGIN IMMEDIATE");
    reserveLegacyInventoryReceiptHistory(db);
    assert.equal(legacyInventorySeenLine(db,4),4004);
    db.exec("ROLLBACK");
    assert.equal(legacyInventorySeenLine(db,4),0);
    assert.deepEqual(receipts(),before);
    reserveLegacyInventoryReceiptHistory(db);
    for(const [id,line] of expected)assert.equal(legacyInventorySeenLine(db,id),line,"owner "+id);
    assert.equal(legacyInventorySeenLine(db,99),0);
    for(const id of expected.keys())assert.deepEqual(readLegacyMonoOrder(db,id),[]);
    assert.deepEqual(receipts(),before);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM legacy_inventory_items").get().n,0);
    // Reused numeric recipient ID must not alias a sender's surviving receipt,
    // without claiming this is the same historical account.
    db.exec("INSERT INTO users VALUES(99)");
    assert.equal(legacyInventorySeenLine(db,99),99999999);
    reserveLegacyInventoryReceiptHistory(db);
    db.exec("DELETE FROM users WHERE id=26");
    assert.equal(db.prepare("SELECT COUNT(*) n FROM player_shop_sales").get().n,0);
    assert.equal(legacyInventorySeenLine(db,4),4004);
    assert.equal(legacyInventorySeenLine(db,5),5005);
    assert.equal(legacyInventorySeenLine(db,99),99999999);
    db.exec("DELETE FROM users WHERE id=8");
    assert.equal(legacyInventorySeenLine(db,9),9009);
    db.close();db=new DatabaseSync(file);init();
    reserveLegacyInventoryReceiptHistory(db);
    assert.equal(legacyInventorySeenLine(db,4),4004);
    assert.equal(legacyInventorySeenLine(db,9),9009);
    assert.equal(legacyInventorySeenLine(db,99),99999999);
    assert.equal(legacyInventorySeenLine(db,26),0);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
  }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
