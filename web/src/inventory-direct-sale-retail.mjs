// A13.48: read-only bridge from actual retail holdings to the frozen sale rule.
// No public action, row-selection authority, cleanup or cash mutation here.
import {heldInventoryRows,inventoryLife} from "./inventory-life.mjs";
import {projectDirectSale,projectFrozenDirectSaleForms,resolveDirectSaleSelection} from "./inventory-direct-sale-source.mjs";
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const field=s=>typeof s==="string"&&/^\d+$/.test(s)&&integer(Number(s));

// Frozen dat_dir/gousei.cgi: five drink recipes have an explicit zero f31.
const craftedZeroDrinks=new Set(["アイスコーヒー","ホットコーヒー","焙煎アイスコーヒー","焙煎ホットコーヒー","ミルクコーヒー"]);
const knownCraftedZero=row=>row.durability_unit==="回"&&row.effect==="無"&&
  ((row.category==="ドリンク"&&craftedZeroDrinks.has(row.original_name))||
   (row.category==="食料品"&&row.original_name==="アイスクリーム"));
// Only reviewed acquisition paths writing a numeric held-row f31.
// Received gifts have an explicit zero, not a blank acquisition price.
export function projectPurchasedDirectSale(row,now){
  return projectPurchasedDirectSaleRow(row,now,false);
}

// A separate, internal read-only projection may inspect the exact exhausted
// count-row boundary selected by the original name/category scan. The normal
// quote API still excludes all exhausted rows.
function projectPurchasedDirectSaleRow(row,now,inspectExhaustedBoundary){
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
     // Six exact zero-price recipes, including ice cream. The food sale form
     // additionally requires the actor's meal cooldown to have elapsed.
     // Blank-price and special-asset recipes remain outside this candidate.
     (row.original_id==="__web_crafting__"&&!knownCraftedZero(row))||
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
  const exhaustedBoundary=inspectExhaustedBoundary&&row.durability_unit==="回"&&life.remaining===0;
  if((!exhaustedBoundary&&(!life.visible||life.remaining<=0))||row.purchased_at>Math.floor(now/1000))return null;
  const usage=row.web_remaining;
  if(usage!=null&&(!integer(usage)||usage>row.durability))return null;
  const rawLast=f[26]===""?0:field(f[26])?Number(f[26]):null;
  if(rawLast===null)return null;
  const lastUsedMs=row.last_used_at_ms??rawLast*1000;
  if(!integer(lastUsedMs)||lastUsedMs>now)return null;
  const interval=Number(f[23]);
  if(!integer(lastUsedMs+interval*60000))return null;
  if(exhaustedBoundary&&(lastUsedMs+interval*60000>now||
     Math.floor(lastUsedMs/1000)+interval*60!==Math.floor(now/1000)))return null;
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

// Bridge the complete trusted Web row order to the frozen item forms and raw
// name/category scan. Never convert a visible-row click into a different
// item identity, including V113's hidden zero-durability first row.
// This remains an internal candidate, not a public inventory endpoint.
export function resolvePurchasedDirectSaleFormCandidate(args){
  return resolvePurchasedDirectSaleFormInternal(args,false);
}

// V113: distinguish the actual source-selected exhausted row from the
// visible form that made the original POST reachable. Read-only evidence
// for a future explicit confirmation; never grants transaction permission.
export function inspectPurchasedDirectSaleFormTargetCandidate(args){
  return resolvePurchasedDirectSaleFormInternal(args,true);
}
function resolvePurchasedDirectSaleFormInternal({rows,userId,name,category,now,itemId,sourceLine,mealCooldownUntilMs}={},inspectTarget){
  const args={rows,userId,name,category,now,itemId,sourceLine};
  const selection=resolvePurchasedDirectSaleCandidate(args);
  if(!integer(mealCooldownUntilMs))throw Error("無效本人食事時間");
  if(selection.status==="not-found")return selection;
  const deny=(status,selected=null)=>({status,selected,quote:null,waits:[]});
  const sourceRows=[];
  const lastMs=[];
  for(const row of rows){
    let f;
    try{f=JSON.parse(row.raw_fields_json);}catch{return deny("form-source-unknown");}
    if(!Array.isArray(f)||f.length!==33||f[0]!==row.category||f[1]!==row.original_name||
       f[9]!==row.effect||f[22]!==row.durability_unit||
       !field(f[21])||Number(f[21])!==row.durability||!field(f[30])||
       Number(f[30])!==row.purchased_at||!field(f[23])||
       !["回","日"].includes(row.durability_unit))return deny("form-source-unknown");
    const durability=row.durability_unit==="回"?(row.web_remaining??row.durability):row.durability;
    const rawLast=f[26]===""?0:field(f[26])?Number(f[26]):null;
    if(rawLast===null)return deny("form-source-unknown");
    const used=row.last_used_at_ms??rawLast*1000;
    if(!integer(durability)||durability>row.durability||!integer(used)||used>now||
       !integer(used+Number(f[23])*60000)||row.purchased_at>Math.floor(now/1000))
      return deny("form-source-unknown");
    lastMs.push(used);
    sourceRows.push({name:row.original_name,category:row.category,durability,
      unit:row.durability_unit,purchasedAt:row.purchased_at,lastUsedAt:Math.floor(used/1000),
      intervalMinutes:Number(f[23]),unitPrice:field(f[31])?Number(f[31]):null});
  }
  const index=rows.findIndex(row=>row.id===itemId&&row.source_line===sourceLine&&
    row.original_name===name&&row.category===category);
  if(index<0)return deny("not-found");
  const seconds=Math.floor(now/1000);
  const forms=projectFrozenDirectSaleForms({rows:sourceRows,now:seconds,
    mealCooldownUntil:Math.floor(mealCooldownUntilMs/1000)});
  if(!forms[index].saleForm)return deny("form-blocked");
  // Preserve Web's existing finer cooldown for the same complete name set.
  if(sourceRows.some((r,i)=>r.name===name&&r.category!=="ギフト"&&
     !(r.unit==="日"&&r.durability-Math.trunc((seconds-r.purchasedAt)/86400)<=0)&&
     lastMs[i]+r.intervalMinutes*60000>now)||
     (["食料品","ファーストフード"].includes(category)&&mealCooldownUntilMs>now))
    return deny("form-blocked");
  // An empty source price cannot be guessed to be zero. A matching row
  // must not disappear from the original scan merely because it cannot
  // be projected by Web. Earlier unknown prices conservatively block.
  if(sourceRows.some(r=>r.name===name&&r.category===category&&r.unitPrice===null))
    return deny("blocked-row");
  const raw=resolveDirectSaleSelection({rows:sourceRows,name,category,now:seconds});
  if(raw.status!=="sold")return deny(raw.status);
  if(raw.index!==index){
    const selected=rows[raw.index];
    const pin={itemId:selected.id,sourceLine:selected.source_line};
    if(inspectTarget&&sourceRows[raw.index].unit==="回"&&sourceRows[raw.index].durability===0&&raw.price===0){
      const formQuote=projectPurchasedDirectSale(rows[index],now);
      const quote=projectPurchasedDirectSaleRow(selected,now,true);
      if(formQuote?.status==="sold"&&quote?.status==="sold"&&quote.remaining===0&&quote.price===0)
        return {status:"requires-explicit-target",form:{itemId,sourceLine},selected:pin,quote,waits:[]};
    }
    return deny("selection-mismatch",pin);
  }
  if(selection.status==="sold"&&selection.quote.price!==raw.price)return deny("blocked-row");
  return selection;
}
