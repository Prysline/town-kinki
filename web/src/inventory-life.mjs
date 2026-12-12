// 原版 basic.cgi::item：耗盡「回」制物品在最後使用間隔結束後清離持有欄；
// 「日」制物品在購入日起算的有效天數歸零後不再屬於持有物。
// 保留資料庫原始 33 欄及使用／交易歷史，僅決定目前是否列入「持有」。
// 無法確認購買或間隔時間的異常匯入資料，不擅自當作已過期刪除。
const DAY_MS=86400000;
const MINUTE_MS=60000;
function safeNonnegative(n){return Number.isSafeInteger(n)&&n>=0;}
export function inventoryLife(row,now=Date.now()){
  const original=row?.durability;
  const unit=row?.durability_unit;
  const used=row?.web_remaining??row?.used_remaining??row?.remaining;
  const remaining=safeNonnegative(used)?used:original;
  const result={remaining:safeNonnegative(remaining)?remaining:0,visible:true,removeAt:null};
  if(!Number.isSafeInteger(now)||now<0||!safeNonnegative(original))return result;
  if(unit==="日"){
    const purchased=row.purchased_at;
    if(!Number.isSafeInteger(purchased)||purchased<=0)return result;
    const removeAt=purchased*1000+original*DAY_MS;
    if(!Number.isSafeInteger(removeAt))return result;
    const elapsed=Math.max(0,Math.floor((Math.floor(now/1000)-purchased)/86400));
    return {remaining:Math.max(0,original-elapsed),visible:now<removeAt,removeAt};
  }
  if(unit!=="回"||result.remaining>0)return result;
  let raw;
  try{raw=JSON.parse(row.raw_fields_json);}catch{return result;}
  if(!Array.isArray(raw)||raw.length!==33||
     raw[0]!==row.category||raw[1]!==row.original_name||
     raw[22]!=="回"||!/^(0|[1-9][0-9]*)$/.test(raw[23]??""))
    return result;
  const interval=Number(raw[23]);
  const lastUsed=row.last_used_at_ms??row.web_last_used_at??
    (safeNonnegative(row.last_used_at)?row.last_used_at*1000:0);
  const removeAt=lastUsed+interval*MINUTE_MS+1;
  if(!safeNonnegative(lastUsed)||!Number.isSafeInteger(removeAt))return result;
  return {remaining:0,visible:now<removeAt,removeAt};
}

// 只讀視圖：背包格數與物品顯示使用相同判斷；不改寫匯入來源與歷史。
export function heldInventoryRows(db,userId,now=Date.now()){
  const table=db.prepare(
    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='legacy_inventory_items'"
  ).get();
  if(!table)return [];
  const usage=db.prepare(
    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='legacy_item_usage'"
  ).get();
  const rows=usage?db.prepare([
    "SELECT i.*,u.remaining AS web_remaining,u.last_used_at_ms",
    "FROM legacy_inventory_items i LEFT JOIN legacy_item_usage u",
    "ON u.user_id=i.user_id AND u.source_line=i.source_line",
    "WHERE i.user_id=? ORDER BY i.source_line"
  ].join(" ")).all(userId):db.prepare(
    "SELECT * FROM legacy_inventory_items WHERE user_id=? ORDER BY source_line"
  ).all(userId);
  return withoutFamilyExhausted(db,rows).filter(row=>inventoryLife(row,now).visible);
}

// Feeding has immediate removal semantics, independent of the ordinary item-use timer.
export function withoutFamilyExhausted(db,rows){
  if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='family_food_exhausted'").get())return rows;
  const retired=db.prepare("SELECT 1 FROM family_food_exhausted WHERE item_id=?");
  return rows.filter(row=>!retired.get(row.id));
}

// Active coupon balance lives in the sole ledger, not a fabricated inventory row.
// A positive original ギフト coupon row occupies exactly one purchased-gift slot.
// Older isolated fixtures without the events schema have no active coupon row.
export function activeCouponGiftSlots(db,userId){
  if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='character_coupons'").get())return 0;
  return db.prepare("SELECT 1 FROM character_coupons WHERE user_id=? AND quantity>0").get(userId)?1:0;
}

// basic.cgi::item L2222/L2366-2371 and item_do L2609/L2624 omit exhausted rows on writeback.
// Frozen prezento coupon: zero interval, blank last-use date; original comparison is strict < time().
// Caller owns the operation/transaction. Never call from snapshot, browsing or replay.
export function clearExhaustedCouponRows(db,userId,now){
  if(!Number.isSafeInteger(userId)||userId<1||!Number.isSafeInteger(now)||now<1000)
    return {removed:false};
  if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='character_coupons'").get())return {removed:false};
  return {removed:db.prepare("DELETE FROM character_coupons WHERE user_id=? AND quantity=0").run(userId).changes===1};
}
export function clearExhaustedCouponOnInventoryOpen(db,userId,now){
  if(!Number.isSafeInteger(userId)||userId<1||!Number.isSafeInteger(now)||now<1000)
    throw new Error("無效的持有物開啟請求");
  return clearExhaustedCouponRows(db,userId,now);
}

// 單一資料來源：容量使用目前有效的持有格，不用原始封存筆數或前端前 50 筆。
// 原版 town_ini.cgi: 一般物品 25、本人禮品 10、收到的禮品 10。
// 同一物品最多 5 組是耐久合併限制，不是 5 個格位。
export function inventorySlotUsage(db,userId,now=Date.now()){
  const used={general:0,purchasedGift:activeCouponGiftSlots(db,userId),receivedGift:0};
  for(const row of heldInventoryRows(db,userId,now)){
    if(inventoryLife(row,now).remaining<=0)continue;
    if(row.category==="ギフト")used.purchasedGift++;
    else if(row.category==="ギフト商品")used.receivedGift++;
    else used.general++;
  }
  return {
    general:{used:used.general,limit:25},
    purchasedGift:{used:used.purchasedGift,limit:10},
    receivedGift:{used:used.receivedGift,limit:10}
  };
}
