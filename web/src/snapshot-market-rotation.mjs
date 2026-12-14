// Stateful snapshot market rotation. Each original transaction retains its own owner and boundary.
export function settleSnapshotMarkets({db,meals,ensureDiningRotation,listedDiningMeals,publicTownMap,RETAIL_SHOPS,retailCatalog,ensureRetailDay,listRetailStock,VENDING_SYMBOL,vendingCatalog,ensureVendingRotation,GAME_TIMEZONE,listVendingStock,retailItemDetails,fishingCatalog,ensureFishingStock,EQUIPMENT_SYMBOL,COUPON_SHOP_SYMBOL,GIFT_SHOP_SYMBOL,RECYCLE_SYMBOL,WHOLESALE_SYMBOL,wholesaleCatalog,ensureWholesaleDay,listWholesaleGoods},updated,today,now){
  // 每間食堂使用原版兩份食品來源；本遊戲伺服器上的所有玩家共用同一份
  // SQLite 菜單與剩餘份數，避免每次查看時重新抽選或單人買光不影響別人。
  let dailyMeals=[];
  if(updated){
    db.exec("BEGIN IMMEDIATE");
    try{
      ensureDiningRotation(db,meals,today);
      db.exec("COMMIT");
    }catch(error){db.exec("ROLLBACK");throw error;}
    dailyMeals=listedDiningMeals(db,meals);
  }
  // 真正設於角色所在城鎮地圖中的百貨店才可瀏覽／購買；不提供無建築直購捷徑。
  const retailMap=updated ? publicTownMap(db,updated.townId,false) : null;
  const retailAvailable=retailMap?.configured ? Object.entries(RETAIL_SHOPS)
    .filter(([,symbol])=>retailMap.cells.some(cell=>cell.key===symbol))
    .map(([shop])=>shop) : [];
  let retailGoods=[];
  if(retailAvailable.length){
    db.exec("BEGIN IMMEDIATE");
    try{ensureRetailDay(db,retailCatalog,today);db.exec("COMMIT");}
    catch(error){db.exec("ROLLBACK");throw error;}
    retailGoods=listRetailStock(db,retailCatalog,retailAvailable);
  }
  // 自販機獨立於百貨，販售商品來源 dat_dir/jihanki.cgi、以當地中午換檔。
  const vendingAvailable=Boolean(retailMap?.configured&&
    retailMap.cells.some(cell=>cell.key===VENDING_SYMBOL));
  let vendingGoods=[];
  if(vendingAvailable){
    db.exec("BEGIN IMMEDIATE");
    try{
      ensureVendingRotation(db,vendingCatalog,now,GAME_TIMEZONE);
      db.exec("COMMIT");
    }catch(error){db.exec("ROLLBACK");throw error;}
    // 與百貨共用同一份原版 33 欄效果解讀，只向前端傳必要明細。
    const bySku=new Map(vendingCatalog.map(item=>[item.sku,item]));
    vendingGoods=listVendingStock(db,vendingCatalog).map(good=>({
      ...good,details:retailItemDetails(bySku.get(good.sku))
    }));
  }
  const baitShopIsHere=Boolean(retailMap?.configured&&retailMap.cells.some(cell=>cell.key==="販売1"));
  if(baitShopIsHere){
    db.exec("BEGIN IMMEDIATE");
    try{
      ensureFishingStock(db,fishingCatalog.bait,today);
      db.exec("COMMIT");
    }catch(error){db.exec("ROLLBACK");throw error;}
  }
  const equipmentAvailable=Boolean(retailMap?.configured&&
    retailMap.cells.some(cell=>cell.key===EQUIPMENT_SYMBOL));
  const couponShopAvailable=Boolean(retailMap?.configured&&
    retailMap.cells.some(cell=>cell.key===COUPON_SHOP_SYMBOL));
  const giftShopAvailable=Boolean(retailMap?.configured&&
    retailMap.cells.some(cell=>cell.key===GIFT_SHOP_SYMBOL));
  const recycleAvailable=Boolean(retailMap?.configured&&
    retailMap.cells.some(cell=>cell.key===RECYCLE_SYMBOL));
  const wholesaleAvailable=Boolean(retailMap?.configured&&
    retailMap.cells.some(cell=>cell.key===WHOLESALE_SYMBOL));
  let wholesaleGoods=[];
  if(wholesaleAvailable){
    db.exec("BEGIN IMMEDIATE");
    try{ensureWholesaleDay(db,wholesaleCatalog,today);db.exec("COMMIT");}
    catch(error){db.exec("ROLLBACK");throw error;}
    wholesaleGoods=listWholesaleGoods(db,wholesaleCatalog);
  }
  return {dailyMeals,retailMap,retailAvailable,retailGoods,vendingAvailable,vendingGoods,equipmentAvailable,couponShopAvailable,giftShopAvailable,recycleAvailable,wholesaleAvailable,wholesaleGoods};
}
