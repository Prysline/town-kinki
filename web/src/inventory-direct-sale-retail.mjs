// A13.48: read-only bridge from actual retail holdings to the frozen sale rule.
// No public action, row-selection authority, cleanup or cash mutation here.
import {heldInventoryRows,inventoryLife} from "./inventory-life.mjs";
import {projectDirectSale} from "./inventory-direct-sale-source.mjs";
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const field=s=>typeof s==="string"&&/^\d+$/.test(s)&&integer(Number(s));

// Frozen dat_dir/gousei.cgi: five drink recipes have an explicit zero f31.
const craftedZeroDrinks=new Set(["アイスコーヒー","ホットコーヒー","焙煎アイスコーヒー","焙煎ホットコーヒー","ミルクコーヒー"]);
// Only reviewed acquisition paths writing a numeric held-row f31.
// Received gifts have an explicit zero, not a blank acquisition price.
export function projectPurchasedDirectSale(row,now){
  if(!row||!["__web_retail__","__web_store__","__web_recycle__","__web_treasure__","__web_fishing__","__web_gift__","__web_crafting__"].includes(row.original_id)||
     // Frozen treasure pool only grants ordinary count-unit inventory; the sole
     // day-unit prize is the excluded final entry and has an immediate effect.
     (row.original_id==="__web_treasure__"&&(row.durability_unit!=="回"||row.effect!=="無"))||
     // Fishing catches share the origin, but all twelve obtainable catches
     // preserve an empty f31. Only the actual purchased bait category is covered.
     (row.original_id==="__web_fishing__"&&(row.category!=="餌"||row.durability_unit!=="回"||row.effect!=="無"))||
     // Only the verified non-food, ordinary count-unit received-gift path.
     // The same origin also holds converted, unsent gifts; never sell those.
     (row.original_id==="__web_gift__"&&(row.category!=="ギフト商品"||row.durability_unit!=="回"||row.effect!=="無"))||
     // Only the five source-pinned zero-price crafted drinks, not the food,
     // blank-price or special-asset recipes. Public form gates are separate.
     (row.original_id==="__web_crafting__"&&(row.category!=="ドリンク"||
       row.durability_unit!=="回"||row.effect!=="無"||!craftedZeroDrinks.has(row.original_name)))||
     row.category==="ギフト"||row.original_name==="健康保険"||row.original_name==="クーポン"||
     row.original_name==="クレジットカード"||row.effect==="クレジット"||
     !integer(now)||!integer(row.id)||row.id===0||
     !integer(row.source_line)||row.source_line===0||
     !integer(row.purchased_at)||row.purchased_at===0||
     !integer(row.durability)||!["回","日"].includes(row.durability_unit))return null;
  let f;
  try{f=JSON.parse(row.raw_fields_json);}catch{return null;}
  if(!Array.isArray(f)||f.length!==33||f[0]!==row.category||
     f[1]!==row.original_name||f[9]!==row.effect||
     !field(f[21])||Number(f[21])!==row.durability||
     f[22]!==row.durability_unit||!field(f[30])||
     Number(f[30])!==row.purchased_at||!field(f[31])||!field(f[23])||
     (["__web_gift__","__web_crafting__"].includes(row.original_id)&&f[31]!=="0"))return null;
  const life=inventoryLife(row,now);
  if(!life.visible||life.remaining<=0||row.purchased_at>Math.floor(now/1000))return null;
  const usage=row.web_remaining;
  if(usage!=null&&(!integer(usage)||usage>row.durability))return null;
  const rawLast=f[26]===""?0:field(f[26])?Number(f[26]):null;
  if(rawLast===null)return null;
  const lastUsedMs=row.last_used_at_ms??rawLast*1000;
  if(!integer(lastUsedMs)||lastUsedMs>now)return null;
  const interval=Number(f[23]);
  if(!integer(lastUsedMs+interval*60000))return null;
  const quote=projectDirectSale({
    now:Math.floor(now/1000),purchasedAt:row.purchased_at,
    lastUsedAt:Math.floor(lastUsedMs/1000),intervalMinutes:interval,
    durability:row.durability_unit==="日"?row.durability:life.remaining,
    unit:row.durability_unit,unitPrice:Number(f[31])
  });
  // Preserve existing Web millisecond cooldown; do not open an early action
  // within the last fractional second. The raw Perl projection remains intact.
  const status=quote.status==="sold"&&lastUsedMs+interval*60000>now
    ?"item-cooldown":quote.status;
  return {itemId:row.id,sourceLine:row.source_line,name:row.original_name,
    category:row.category,unit:row.durability_unit,unitPrice:Number(f[31]),
    remaining:quote.remaining,status,price:status==="sold"?quote.price:null};
}

export function projectRetailDirectSale(row,now){
  return row?.original_id==="__web_retail__"?projectPurchasedDirectSale(row,now):null;
}

// Owner-scoped source-line order. This is an inventory projection, NOT the
// original ordered name/category selection over every legal origin.
export function listRetailDirectSaleProjections(db,userId,now){
  if(!integer(userId)||userId===0||!integer(now))throw Error("無效持有物查詢");
  return heldInventoryRows(db,userId,now).flatMap(row=>{
    const result=projectRetailDirectSale(row,now);
    return result?[result]:[];
  });
}

// Still only a read-only projection, NOT a cross-origin ordered selection.
export function listPurchasedDirectSaleProjections(db,userId,now){
  if(!integer(userId)||userId===0||!integer(now))throw Error("無效持有物查詢");
  return heldInventoryRows(db,userId,now).flatMap(row=>{
    const result=projectPurchasedDirectSale(row,now);
    return result?[result]:[];
  });
}

// Candidate only. The caller supplies a complete ordered set of this owner's
// held rows, including non-saleable origins. Do not infer original ordering
// from origin-specific sourceLine ranges or from the UI's filtered list.
// Never silently substitute another row for the explicit Web row identity.
export function resolvePurchasedDirectSaleCandidate({rows,userId,name,category,now,itemId,sourceLine}={}){
  if(!Array.isArray(rows)||!integer(userId)||userId===0||!integer(now)||
     !integer(itemId)||itemId===0||!integer(sourceLine)||sourceLine===0||
     typeof name!=="string"||!name||typeof category!=="string"||!category||
     rows.some(row=>!row||row.user_id!==userId))
    throw Error("無效本人持有物出售選擇");
  const waits=[];
  const result=(status,selected=null,quote=null)=>({status,selected,quote,waits});
  if(category==="ギフト"||!rows.some(row=>row.id===itemId&&row.source_line===sourceLine&&
      row.original_name===name&&row.category===category&&inventoryLife(row,now).visible))
    return result("not-found");
  for(const row of rows){
    if(row.original_name!==name||row.category!==category||!inventoryLife(row,now).visible)continue;
    const pin={itemId:row.id,sourceLine:row.source_line};
    const quote=projectPurchasedDirectSale(row,now);
    // A matching held row of an unverified origin (or invalid/zero remaining
    // fields) cannot be dropped just because the next row has a valid quote.
    if(!quote)return result("blocked-row",pin);
    if(quote.status==="purchase-wait"){waits.push(pin);continue;}
    if(quote.status==="item-cooldown")return result("item-cooldown",pin,quote);
    if(quote.status!=="sold"||!integer(quote.price))return result("blocked-row",pin);
    if(pin.itemId!==itemId||pin.sourceLine!==sourceLine)
      return result("selection-mismatch",pin,quote);
    return result("sold",pin,quote);
  }
  return result(waits.length?"purchase-wait":"not-found");
}
