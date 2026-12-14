import * as housingReadModel from "../src/housing-read-model.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { parseHouseCatalog, getHouseQuote, getHouseSaleQuote, initHousingTables, listHouses, listHouseEvents, publicHouseCatalog, buildHouse, renameHouse, sellHouse, getHouseRemodelQuote, remodelHouse, listHouseRemodelEvents } from "../src/housing.mjs";
import { initTownMapTable, storeTownMap, readTownMap, editTownTile } from "../src/town-storage.mjs";
import { emptyTownMap, describeTile } from "../src/town-map.mjs";
import { initBankTables, bankLedger } from "../src/banking.mjs";
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const cfg = readFileSync(resolve(repoRoot, "town_ini.cgi"), "utf8");
const commands = readFileSync(resolve(repoRoot, "command.pl"), "utf8");
const catalog = parseHouseCatalog(cfg, commands);
const smallHouse = "house/kamakura.gif";
const largeHouse = "house/house_1.gif";

function createDb() {
  const db = new DatabaseSync(":memory:");
  db.exec([
    "PRAGMA foreign_keys=ON;",
    "CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT NOT NULL);",
    "CREATE TABLE characters (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), name TEXT NOT NULL, town_id INTEGER NOT NULL, money INTEGER NOT NULL, bank INTEGER NOT NULL);"
  ].join("\n"));
  initTownMapTable(db);
  initHousingTables(db);
  initBankTables(db);
  db.prepare("INSERT INTO users(id,username) VALUES(1,'player1'),(2,'player2')").run();
  db.prepare("INSERT INTO characters(user_id,name,town_id,money,bank) VALUES(1,'甲',3,100000000,100000000),(2,'乙',3,100000000,100000000)").run();
  const tiles = emptyTownMap();
  tiles[0] = "空地";
  tiles[1] = "空地2";
  tiles[2] = "空地3";
  tiles[3] = "銀行";
  tiles[4] = "42_1=空地";
  storeTownMap(db, 3, {tiles}, "web-edited");
  return db;
}

test("原版外觀、室內等級、城鎮地價與最多五棟相關建築設定能解析", () => {
  assert.equal(catalog.landWan.join(","), "5000,2000,1000,500");
  assert.deepEqual(catalog.interiorWan, [1200,800,400,100]);
  assert.equal(catalog.legacyMaximumHouses, 5);
  assert.ok(catalog.houses.length >= 60);
  assert.equal(catalog.houses.find(x=>x.id === smallHouse).priceWan, 50);
  assert.equal(catalog.houses.find(x=>x.id === largeHouse).priceWan, 160);
  assert.ok(catalog.houses.some(x=>x.supported === false));
  assert.ok(publicHouseCatalog(catalog, 3, 0).canBuild);
  assert.equal(publicHouseCatalog(catalog, 3, 1).canBuild, false);
});

test("原版住宅價格依城鎮地價、外觀與室內等級加總，並以萬圓轉為元", () => {
  const quote = getHouseQuote(catalog, 3, smallHouse, 3);
  assert.equal(quote.landWan, 500);
  assert.equal(quote.appearanceWan, 50);
  assert.equal(quote.interiorWan, 100);
  assert.equal(quote.totalWan, 650);
  assert.equal(quote.total, 6500000);
  assert.equal(getHouseQuote(catalog, 0, largeHouse, 0).total, 63600000);
  assert.throws(() => getHouseQuote(catalog, 3, "house/not-there.gif", 3), /外觀/);
  assert.throws(() => getHouseQuote(catalog, 3, smallHouse, -1), /室內/);
  assert.throws(() => getHouseQuote(catalog, 3, smallHouse, 3, 1), /第一筆/);
});

test("建造住宅為交易式原子操作：扣現金、保留舊空地代碼及登記所有權", () => {
  const db = createDb();
  try {
    const result = buildHouse(db, catalog, 1, {row:0,column:0},
      {image:smallHouse,interiorRank:3,payment:"cash"}, 123456);
    assert.equal(result.quote.total, 6500000);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=1").get().money, 93500000);
    assert.equal(db.prepare("SELECT bank FROM characters WHERE user_id=1").get().bank, 100000000);
    const owner = listHouses(db, 1);
    assert.equal(owner.length, 1);
    assert.equal(owner[0].name, "甲的家");
    assert.equal(owner[0].ownerUserId, 1);
    assert.equal(owner[0].originalPlot, "空地");
    assert.equal(owner[0].location, "A1");
    assert.equal(owner[0].builtAt, 123456);
    const tile = readTownMap(db, 3).tiles[0];
    assert.equal(tile, "webhouse_" + result.houseId + "=空地");
    assert.equal(describeTile(tile).category, "house");
  } finally { db.close(); }
});

test("房屋不可重複購買，同一位玩家不可在不同格子建造第二筆一般住宅", () => {
  const db = createDb();
  try {
    const options = {image:smallHouse,interiorRank:3,payment:"cash"};
    buildHouse(db,catalog,1,{row:0,column:0},options);
    assert.throws(() => buildHouse(db,catalog,2,{row:0,column:0},options), /不是可建造/);
    assert.throws(() => buildHouse(db,catalog,1,{row:0,column:1},options), /第一筆/);
    const second = buildHouse(db,catalog,2,{row:0,column:1},options);
    assert.equal(second.quote.total,6500000);
    assert.equal(listHouses(db).length,2);
  } finally { db.close(); }
});

test("銀行存款付款、不足款項、偽造費用及非空地均不會破壞資產", () => {
  const db = createDb();
  try {
    const moneyBefore = db.prepare("SELECT money,bank FROM characters WHERE user_id=1").get();
    assert.throws(() => buildHouse(db,catalog,1,{row:0,column:3},
      {image:smallHouse,interiorRank:3,payment:"cash"}), /不是可建造/);
    assert.throws(() => buildHouse(db,catalog,1,{row:0,column:4},
      {image:smallHouse,interiorRank:3,payment:"cash"}), /不是可建造/);
    assert.throws(() => buildHouse(db,catalog,1,{row:0,column:0},
      {image:smallHouse,interiorRank:3,payment:"free"}), /付款方式/);
    assert.deepEqual(db.prepare("SELECT money,bank FROM characters WHERE user_id=1").get(), moneyBefore);
    db.prepare("UPDATE characters SET money=50 WHERE user_id=1").run();
    assert.throws(() => buildHouse(db,catalog,1,{row:0,column:0},
      {image:smallHouse,interiorRank:3,payment:"cash",price:1}), /現金不足/);
    assert.equal(readTownMap(db,3).tiles[0],"空地");
    assert.equal(listHouses(db).length,0);
    const result = buildHouse(db,catalog,1,{row:0,column:2},
      {image:smallHouse,interiorRank:3,payment:"bank",price:1});
    assert.equal(result.quote.total,6500000);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=1").get().money,50);
    assert.equal(db.prepare("SELECT bank FROM characters WHERE user_id=1").get().bank,93500000);
    const ledger = bankLedger(db,1);
    assert.equal(ledger[0].action,"住宅建造");
    assert.equal(ledger[0].debit,6500000);
    assert.equal(ledger[0].balance,93500000);
  } finally { db.close(); }
});

test("已建造房屋不可由單機編輯器刪除或覆蓋，原版舊屋也不可修改", () => {
  const db = createDb();
  try {
    buildHouse(db,catalog,1,{row:0,column:0},
      {image:smallHouse,interiorRank:3,payment:"cash"});
    assert.throws(() => editTownTile(db,3,0,0,""), /不可/);
    assert.throws(() => editTownTile(db,3,0,0,"銀行"), /不可/);
    assert.throws(() => editTownTile(db,3,0,4,"空地"), /不可/);
    assert.equal(readTownMap(db,3).tiles[0].startsWith("webhouse_"),true);
  } finally { db.close(); }
});

test("只能替自己的房屋改名，不允許他人或無效名稱", () => {
  const db = createDb();
  try {
    const result = buildHouse(db,catalog,1,{row:0,column:0},
      {image:smallHouse,interiorRank:3,payment:"cash"});
    assert.throws(() => renameHouse(db,2,result.houseId,"竄改名稱"),/找不到你擁有/);
    assert.throws(() => renameHouse(db,1,result.houseId,"<img src=x>"),/有效字元/);
    assert.deepEqual(renameHouse(db,1,result.houseId,"綠色小屋"),{houseId:result.houseId,name:"綠色小屋"});
    assert.equal(listHouses(db,1)[0].name,"綠色小屋");
  } finally { db.close(); }
});


test("依原版出售只退城鎮土地地價，不退房屋外觀或裝潢費", () => {
  const db = createDb();
  try {
    assert.equal(getHouseSaleQuote(catalog, 3).refund, 5000000);
    assert.equal(getHouseSaleQuote(catalog, 0).refund, 50000000);
    const bought = buildHouse(db, catalog, 1, { row:0, column:0 },
      { image:smallHouse, interiorRank:3, payment:"cash" }, 1000);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=1").get().money, 93500000);
    const sale = sellHouse(db, catalog, 1, bought.houseId, 2000);
    assert.equal(sale.refund, 5000000);
    assert.equal(sale.landWan, 500);
    assert.equal(sale.originalPlot, "空地");
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=1").get().money, 98500000);
    assert.equal(readTownMap(db, 3).tiles[0], "空地");
    assert.equal(listHouses(db, 1).length, 0);
    assert.equal(listHouseEvents(db, 1).length, 2);
    assert.deepEqual(listHouseEvents(db, 1).map(x => [x.action,x.amount]), [
      ["sold",5000000], ["built",6500000]
    ]);
  } finally { db.close(); }
});

test("出售後可重新買屋，需精確恢復原始空地種類", () => {
  const db = createDb();
  try {
    const first = buildHouse(db,catalog,1,{row:0,column:1},
      {image:smallHouse,interiorRank:3,payment:"bank"});
    assert.equal(first.quote.total,6500000);
    const sold = sellHouse(db,catalog,1,first.houseId);
    assert.equal(sold.originalPlot,"空地2");
    assert.equal(readTownMap(db,3).tiles[1],"空地2");
    const second = buildHouse(db,catalog,1,{row:0,column:2},
      {image:largeHouse,interiorRank:3,payment:"bank"});
    assert.equal(second.quote.total,7600000);
    assert.notEqual(second.houseId,first.houseId);
    assert.throws(() => sellHouse(db,catalog,1,first.houseId),/可能已出售/);
    assert.equal(listHouses(db,1)[0].location,"A3");
    assert.deepEqual(listHouseEvents(db,1).map(x => x.action),["built","sold","built"]);
  } finally { db.close(); }
});

test("非屋主出售、重複出售、未知房號皆不得退款", () => {
  const db = createDb();
  try {
    const built = buildHouse(db,catalog,1,{row:0,column:0},
      {image:smallHouse,interiorRank:3,payment:"cash"});
    const before = db.prepare("SELECT money FROM characters WHERE user_id=1").get().money;
    assert.throws(() => sellHouse(db,catalog,2,built.houseId),/找不到你擁有/);
    assert.throws(() => sellHouse(db,catalog,1,999999),/找不到你擁有/);
    assert.throws(() => sellHouse(db,catalog,1,0),/無效的房屋編號/);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=1").get().money,before);
    sellHouse(db,catalog,1,built.houseId);
    assert.throws(() => sellHouse(db,catalog,1,built.houseId),/可能已出售/);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=1").get().money,before+5000000);
    assert.equal(listHouseEvents(db,1).filter(x => x.action === "sold").length,1);
    assert.equal(listHouseEvents(db,2).length,0);
  } finally { db.close(); }
});

test("城鎮地圖與住宅所有權不一致時原子回滾，不允許錯誤退款", () => {
  const db = createDb();
  try {
    const built = buildHouse(db,catalog,1,{row:0,column:0},
      {image:smallHouse,interiorRank:3,payment:"cash"});
    const originalBalance=db.prepare("SELECT money FROM characters WHERE user_id=1").get().money;
    const map = readTownMap(db,3);
    const fake = [...map.tiles];
    fake[0]="42_1=空地";
    storeTownMap(db,3,{...map,tiles:fake},"legacy-import");
    assert.throws(() => sellHouse(db,catalog,1,built.houseId),/資料不一致/);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=1").get().money,originalBalance);
    assert.equal(listHouses(db,1).length,1);
    assert.equal(listHouseEvents(db,1).length,1);
    assert.equal(readTownMap(db,3).tiles[0],"42_1=空地");
  } finally { db.close(); }
});

test("出售後安全整數溢位會拒絕出售並維持原房屋", () => {
  const db=createDb();
  try {
    const built=buildHouse(db,catalog,1,{row:0,column:0},
      {image:smallHouse,interiorRank:3,payment:"cash"});
    db.prepare("UPDATE characters SET money=? WHERE user_id=1").run(Number.MAX_SAFE_INTEGER);
    assert.throws(() => sellHouse(db,catalog,1,built.houseId),/超出/);
    assert.equal(listHouses(db,1).length,1);
    assert.equal(readTownMap(db,3).tiles[0],"webhouse_"+built.houseId+"=空地");
  } finally { db.close(); }
});


test("原版住宅改裝不再次計算土地價格，外觀與室內可單獨更換", () => {
  const house={id:7,image:smallHouse,interiorRank:3};
  const both=getHouseRemodelQuote(catalog,house,{image:largeHouse,interiorRank:1});
  assert.equal(both.imageWan,160);
  assert.equal(both.interiorWan,800);
  assert.equal(both.totalWan,960);
  assert.equal(both.total,9600000);
  assert.equal(both.image,largeHouse);
  assert.equal(both.interiorRank,1);
  const facade=getHouseRemodelQuote(catalog,house,{image:largeHouse,interiorRank:null});
  assert.equal(facade.total,1600000);
  assert.equal(facade.interiorRank,3);
  const grade=getHouseRemodelQuote(catalog,house,{image:null,interiorRank:0});
  assert.equal(grade.total,12000000);
  assert.equal(grade.image,smallHouse);
  assert.throws(() => getHouseRemodelQuote(catalog,house,{image:null,interiorRank:null}),/至少/);
  assert.throws(() => getHouseRemodelQuote(catalog,house,{image:"unknown",interiorRank:null}),/外觀/);
  assert.throws(() => getHouseRemodelQuote(catalog,house,{image:null,interiorRank:4}),/室內/);
});

test("改裝外觀只扣完整外觀價格，住宅座標、原購入價格、銀行餘額保持不變", () => {
  const db=createDb();
  try {
    const built=buildHouse(db,catalog,1,{row:0,column:0},
      {image:smallHouse,interiorRank:3,payment:"cash"},1000);
    const balance=db.prepare("SELECT money,bank FROM characters WHERE user_id=1").get();
    const result=remodelHouse(db,catalog,1,built.houseId,{image:largeHouse,interiorRank:null},2000);
    assert.equal(result.quote.total,1600000);
    assert.equal(result.quote.oldImage,smallHouse);
    assert.equal(result.quote.image,largeHouse);
    const after=db.prepare("SELECT money,bank FROM characters WHERE user_id=1").get();
    assert.equal(after.money,balance.money-1600000);
    assert.equal(after.bank,balance.bank);
    const home=listHouses(db,1)[0];
    assert.equal(home.image,largeHouse);
    assert.equal(home.interiorRank,3);
    assert.equal(home.purchasePrice,6500000);
    assert.equal(home.location,"A1");
    assert.equal(home.ownerUserId,1);
    assert.equal(readTownMap(db,3).tiles[0],"webhouse_"+built.houseId+"=空地");
    assert.deepEqual(listHouseEvents(db,1).map(x=>x.action),["built"]);
    const history=listHouseRemodelEvents(db,1);
    assert.equal(history.length,1);
    assert.equal(history[0].amount,1600000);
    assert.equal(history[0].newImage,largeHouse);
    assert.equal(history[0].occurredAt,2000);
  } finally {db.close();}
});

test("室內改裝升級與降級一律依所選級別的完整費用收費，沒有舊裝潢差額退款", () => {
  const db=createDb();
  try {
    const built=buildHouse(db,catalog,1,{row:0,column:0},
      {image:smallHouse,interiorRank:3,payment:"cash"});
    const before=db.prepare("SELECT money FROM characters WHERE user_id=1").get().money;
    const upgrade=remodelHouse(db,catalog,1,built.houseId,{image:null,interiorRank:0},2000);
    const downgrade=remodelHouse(db,catalog,1,built.houseId,{image:null,interiorRank:2},3000);
    assert.equal(upgrade.quote.total,12000000);
    assert.equal(downgrade.quote.total,4000000);
    assert.equal(listHouses(db,1)[0].interiorRank,2);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=1").get().money,
      before-12000000-4000000);
    assert.deepEqual(listHouseRemodelEvents(db,1).map(x=>x.newInteriorRank),[2,0]);
    initHousingTables(db);
    assert.equal(listHouseRemodelEvents(db,1).length,2);
  } finally {db.close();}
});

test("改裝權限、缺款、無效請求不會改動任何房屋及交易紀錄", () => {
  const db=createDb();
  try {
    const built=buildHouse(db,catalog,1,{row:0,column:0},
      {image:smallHouse,interiorRank:3,payment:"cash"});
    assert.throws(() => remodelHouse(db,catalog,2,built.houseId,
      {image:largeHouse,interiorRank:null}),/你擁有/);
    assert.throws(() => remodelHouse(db,catalog,1,999999,
      {image:largeHouse,interiorRank:null}),/你擁有/);
    assert.throws(() => remodelHouse(db,catalog,1,built.houseId,
      {image:null,interiorRank:null}),/至少/);
    assert.throws(() => remodelHouse(db,catalog,1,built.houseId,
      {image:null,interiorRank:99}),/室內/);
    db.prepare("UPDATE characters SET money=100 WHERE user_id=1").run();
    assert.throws(() => remodelHouse(db,catalog,1,built.houseId,
      {image:largeHouse,interiorRank:null}),/現金不足/);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=1").get().money,100);
    assert.equal(listHouses(db,1)[0].image,smallHouse);
    assert.equal(listHouseRemodelEvents(db,1).length,0);
    assert.equal(listHouseRemodelEvents(db,2).length,0);
  } finally {db.close();}
});

test("地圖與房屋狀態不一致時改裝回滾，不會部分扣款或改變住宅", () => {
  const db=createDb();
  try {
    const built=buildHouse(db,catalog,1,{row:0,column:0},
      {image:smallHouse,interiorRank:3,payment:"cash"});
    const before=db.prepare("SELECT money FROM characters WHERE user_id=1").get().money;
    const map=readTownMap(db,3);
    const tiles=[...map.tiles];
    tiles[0]="銀行";
    storeTownMap(db,3,{...map,tiles},"test-mismatch");
    assert.throws(() => remodelHouse(db,catalog,1,built.houseId,
      {image:largeHouse,interiorRank:1}),/資料不一致/);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=1").get().money,before);
    assert.equal(listHouses(db,1)[0].image,smallHouse);
    assert.equal(listHouseRemodelEvents(db,1).length,0);
  } finally {db.close();}
});

test("M82 住宅讀取：原公開函式身分、全城排序、本人清冊及完整座標欄位", () => {
  assert.equal(listHouses,housingReadModel.listHouses);
  assert.equal(listHouseEvents,housingReadModel.listHouseEvents);
  assert.equal(listHouseRemodelEvents,housingReadModel.listHouseRemodelEvents);
  const db=createDb();
  try {
    const options={image:smallHouse,interiorRank:3,payment:"cash"};
    const one=buildHouse(db,catalog,1,{row:0,column:0},options,1000);
    db.prepare("UPDATE characters SET town_id=2 WHERE user_id=2").run();
    const tiles=emptyTownMap(); tiles[191]="空地4";
    storeTownMap(db,2,{tiles},"web-edited");
    const two=buildHouse(db,catalog,2,{row:11,column:15},options,2000);
    const changes=db.prepare("SELECT total_changes() AS n").get().n;
    assert.deepEqual(listHouses(db).map(h=>h.id),[two.houseId,one.houseId]);
    assert.deepEqual(listHouses(db,1),[{
      id:one.houseId,ownerUserId:1,ownerName:"甲",townId:3,townName:"和歌山島",
      row:0,column:0,location:"A1",name:"甲的家",image:smallHouse,interiorRank:3,
      purchasePrice:6500000,originalPlot:"空地",builtAt:1000
    }]);
    assert.deepEqual(listHouses(db,2).map(h=>[h.id,h.location,h.townName,h.originalPlot]),
      [[two.houseId,"L16","奈良市","空地4"]]);
    assert.deepEqual(listHouses(db,999),[]);
    assert.equal(db.prepare("SELECT total_changes() AS n").get().n,changes);
  } finally {db.close();}
});

test("M82 住宅讀取：真建造改裝出售紀錄、本人隔離與唯讀副作用", () => {
  const db=createDb();
  try {
    const options={image:smallHouse,interiorRank:3,payment:"cash"};
    const one=buildHouse(db,catalog,1,{row:0,column:0},options,1000);
    const two=buildHouse(db,catalog,2,{row:0,column:1},options,1100);
    remodelHouse(db,catalog,1,one.houseId,{image:largeHouse,interiorRank:2},2000);
    sellHouse(db,catalog,1,one.houseId,3000);
    const changes=db.prepare("SELECT total_changes() AS n").get().n;
    assert.deepEqual(listHouses(db,1),[]);
    assert.deepEqual(listHouses(db,2).map(h=>h.id),[two.houseId]);
    assert.deepEqual(listHouseEvents(db,1).map(({houseId,action,townName,location,image,amount,occurredAt})=>
      [houseId,action,townName,location,image,amount,occurredAt]),[
      [one.houseId,"sold","和歌山島","A1",largeHouse,5000000,3000],
      [one.houseId,"built","和歌山島","A1",smallHouse,6500000,1000]
    ]);
    assert.deepEqual(listHouseRemodelEvents(db,1).map(({houseId,location,oldImage,newImage,oldInteriorRank,newInteriorRank,amount,occurredAt})=>
      [houseId,location,oldImage,newImage,oldInteriorRank,newInteriorRank,amount,occurredAt]),
      [[one.houseId,"A1",smallHouse,largeHouse,3,2,5600000,2000]]);
    assert.deepEqual(listHouseEvents(db,2).map(x=>[x.houseId,x.action]),[[two.houseId,"built"]]);
    assert.deepEqual(listHouseRemodelEvents(db,2),[]);
    assert.equal(db.prepare("SELECT total_changes() AS n").get().n,changes);
  } finally {db.close();}
});

test("M82 住宅讀取：兩種歷史原 ID 倒序、20 預設／50 上限與無效玩家拒絕", () => {
  const db=createDb();
  try {
    const one=buildHouse(db,catalog,1,{row:0,column:0},{image:smallHouse,interiorRank:3,payment:"cash"},1000);
    remodelHouse(db,catalog,1,one.houseId,{image:largeHouse,interiorRank:null},2000);
    // 受控歷史量 fixture：僅驗證查詢範圍，並非玩家進行55次交易。
    const events=db.prepare("INSERT INTO house_events(user_id,house_id,event_type,town_id,row_num,column_num,house_name,image,amount,created_at) SELECT user_id,house_id,event_type,town_id,row_num,column_num,house_name,image,amount,created_at FROM house_events WHERE id=1");
    const remodels=db.prepare("INSERT INTO house_remodel_events(user_id,house_id,town_id,row_num,column_num,old_image,new_image,old_interior_rank,new_interior_rank,amount,created_at) SELECT user_id,house_id,town_id,row_num,column_num,old_image,new_image,old_interior_rank,new_interior_rank,amount,created_at FROM house_remodel_events WHERE id=1");
    for(let i=0;i<54;i++){events.run();remodels.run();}
    const changes=db.prepare("SELECT total_changes() AS n").get().n;
    for(const read of [listHouseEvents,listHouseRemodelEvents]){
      assert.deepEqual(read(db,1).map(x=>x.id),Array.from({length:20},(_,i)=>55-i));
      assert.deepEqual(read(db,1,999).map(x=>x.id),Array.from({length:50},(_,i)=>55-i));
      assert.deepEqual(read(db,1,0).map(x=>x.id),[55]);
      assert.equal(read(db,1,1.5).length,20);
      assert.deepEqual(read(db,2),[]);
      for(const invalid of [0,-1,1.5,"1",null])assert.throws(()=>read(db,invalid),/無效的玩家/);
    }
    assert.equal(db.prepare("SELECT total_changes() AS n").get().n,changes);
  } finally {db.close();}
});
