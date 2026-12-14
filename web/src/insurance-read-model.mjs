// Existing insurance coverage and purchase-history read authority; no writes.
export function createInsuranceReadModel({userIdValid,nowValid,DAY_MS,SAME_ITEM_LIMIT,ITEM_SLOT_LIMIT}){
  // 第 30 階段百貨曾可購買原版健康保険，但未同步舊 Web 的保險權益。
  // 唯有來源確為本 Web 真實購買、33 欄一致的保險才接受為舊購物過渡來源。
  // 已同步的保險不重複相加，統一取真正最晚的有效期限。
  function retailInsuranceExpiry(db,userId){
    const tables=db.prepare([
      "SELECT name FROM sqlite_master WHERE type='table'",
      "AND name IN ('legacy_inventory_items','retail_purchases')"
    ].join(" ")).all();
    if(tables.length!==2)return {expiresAt:0,lastPurchasedAt:null};
    const rows=db.prepare([
      "SELECT i.durability,i.purchased_at,i.category,i.original_name,i.effect,",
      "i.durability_unit,i.raw_fields_json",
      "FROM legacy_inventory_items i WHERE i.user_id=?",
      "AND i.original_id='__web_retail__' AND i.category='日用品'",
      "AND i.original_name='健康保険' AND i.effect='無' AND i.durability_unit='日'",
      "AND EXISTS (SELECT 1 FROM retail_purchases p WHERE p.user_id=i.user_id",
      "AND p.source_line=i.source_line AND p.sku='legacy-356'",
      "AND p.name='健康保険' AND p.shop IN ('depart1','depart2'))"
    ].join(" ")).all(userId);
    let expiresAt=0,lastPurchasedAt=null;
    for(const row of rows){
      let raw;try{raw=JSON.parse(row.raw_fields_json);}catch{continue;}
      if(!Array.isArray(raw)||raw.length!==33||
         raw[0]!=="日用品"||raw[1]!=="健康保険"||
         raw[9]!=="無"||raw[22]!=="日"||
         raw[21]!==String(row.durability)||raw[30]!==String(row.purchased_at)||
         !Number.isSafeInteger(row.durability)||row.durability<=0||
         !Number.isSafeInteger(row.purchased_at)||row.purchased_at<=0)continue;
      const start=row.purchased_at*1000;
      const until=start+row.durability*DAY_MS;
      if(!Number.isSafeInteger(start)||!Number.isSafeInteger(until))continue;
      if(until>expiresAt){expiresAt=until;lastPurchasedAt=start;}
    }
    return {expiresAt,lastPurchasedAt};
  }
  function insuranceCoverage(db,userId,now=Date.now()){
    userIdValid(userId);nowValid(now);
    const record=db.prepare("SELECT active_until,last_purchased_at FROM inventory_items WHERE user_id=? AND item_key='health-insurance'")
      .get(userId);
    const retail=retailInsuranceExpiry(db,userId);
    const until=Math.max(record?.active_until??0,retail.expiresAt);
    return {activeUntil:until>now?until:null,remainingMs:Math.max(0,until-now),
      lastPurchasedAt:record?.last_purchased_at??retail.lastPurchasedAt};
  }
  function inventoryOverview(db,userId,insurance,now=Date.now()) {
    userIdValid(userId);nowValid(now);
    const coverage=insuranceCoverage(db,userId,now);
    const remainingMs=coverage.remainingMs;
    return {
      itemKey:insurance.key,name:insurance.name,category:insurance.category,
      originalName:insurance.originalName,price:insurance.price,
      durationDays:insurance.days,
      maxQuantity:SAME_ITEM_LIMIT,maxSlots:ITEM_SLOT_LIMIT,
      active:remainingMs>0,
      activeUntil:coverage.activeUntil,
      remainingMs,remainingDays:remainingMs>0?Math.ceil(remainingMs/DAY_MS):0,
      canBuy:remainingMs+insurance.days*DAY_MS<=SAME_ITEM_LIMIT*insurance.days*DAY_MS,
      lastPurchasedAt:coverage.lastPurchasedAt
    };
  }
  function hasActiveHealthInsurance(db,userId,insurance,now=Date.now()) {
    return inventoryOverview(db,userId,insurance,now).active;
  }
  function listInsurancePurchases(db,userId,limit=20) {
    userIdValid(userId);
    const cap=Number.isSafeInteger(limit)?Math.max(1,Math.min(50,limit)):20;
    return db.prepare(
      "SELECT id,quantity,paid,active_until,created_at FROM inventory_purchases WHERE user_id=? AND item_key='health-insurance' ORDER BY id DESC LIMIT ?"
    ).all(userId,cap).map(x=>({...x}));
  }
  return {insuranceCoverage,inventoryOverview,hasActiveHealthInsurance,listInsurancePurchases};
}
