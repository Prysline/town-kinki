// A13.48: read-only bridge from actual retail holdings to the frozen sale rule.
// No public action, row-selection authority, cleanup or cash mutation here.
import {heldInventoryRows,inventoryLife} from "./inventory-life.mjs";
import {projectDirectSale} from "./inventory-direct-sale-source.mjs";
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const field=s=>typeof s==="string"&&/^\d+$/.test(s)&&integer(Number(s));

// Only origins whose real purchase path writes the numeric held-row f31.
// Keep this allowlist narrow: no assumption that a blank acquisition price is zero.
export function projectPurchasedDirectSale(row,now){
  if(!row||!["__web_retail__","__web_store__"].includes(row.original_id)||
     row.category==="ギフト"||row.original_name==="健康保険"||
     row.original_name==="クレジットカード"||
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
     Number(f[30])!==row.purchased_at||!field(f[31])||!field(f[23]))return null;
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
