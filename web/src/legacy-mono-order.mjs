// Persistent mono.cgi ordinary-row order metadata, not another inventory store.
// No historical backfill: existing Web source_line namespaces and global IDs
// cannot establish the original order. Unknown rows stay unknown.
import {inventoryLife} from "./inventory-life.mjs";

const APPEND_ORIGINS=`'__web_retail__','__web_store__','__web_recycle__','__web_gift__',
      '__web_fishing__','__web_crafting__','__web_coupon__','__web_treasure__'`;

export function initLegacyMonoOrder(db){
  // A13.55 was an unmerged intermediate candidate. A database actually opened
  // on that candidate may have the broad prefix trigger already installed.
  // Invalidate only its unproven metadata and replace the trigger atomically.
  const old=db.prepare("SELECT sql FROM sqlite_master WHERE type='trigger' AND name='legacy_mono_order_append'").get();
  const upgrade=Boolean(old?.sql?.includes("substr(NEW.original_id,1,6)"));
  if(upgrade)db.exec("SAVEPOINT legacy_mono_order_upgrade");
  try{
    if(upgrade)db.exec(`
      DROP TRIGGER legacy_mono_order_append;
      DELETE FROM legacy_mono_order WHERE item_id IN (
        SELECT id FROM legacy_inventory_items
        WHERE substr(original_id,1,6)='__web_' AND original_id NOT IN (${APPEND_ORIGINS})
      );
    `);
    db.exec(`
    CREATE TABLE IF NOT EXISTS legacy_mono_order(
      item_id INTEGER PRIMARY KEY REFERENCES legacy_inventory_items(id) ON DELETE CASCADE,
      position INTEGER NOT NULL CHECK(position > 0)
    );
    CREATE TRIGGER IF NOT EXISTS legacy_mono_order_append
    AFTER INSERT ON legacy_inventory_items
    -- Only source paths with a verified original append / in-place contract.
    -- An unreviewed Web origin makes the complete order unknown instead.
    WHEN NEW.original_id IN (${APPEND_ORIGINS})
      AND NOT EXISTS (
        SELECT 1 FROM legacy_inventory_items i
        LEFT JOIN legacy_mono_order o ON o.item_id=i.id
        WHERE i.user_id=NEW.user_id AND i.id<>NEW.id AND o.item_id IS NULL
      )
    BEGIN
      INSERT INTO legacy_mono_order(item_id,position)
      SELECT NEW.id, COALESCE(MAX(o.position),0)+1
      FROM legacy_inventory_items i JOIN legacy_mono_order o ON o.item_id=i.id
      WHERE i.user_id=NEW.user_id AND i.id<>NEW.id;
    END;
    CREATE TRIGGER IF NOT EXISTS legacy_mono_order_remove
    AFTER DELETE ON legacy_inventory_items
    BEGIN DELETE FROM legacy_mono_order WHERE item_id=OLD.id; END;
    `);
    if(upgrade)db.exec("RELEASE legacy_mono_order_upgrade");
  }catch(error){
    if(upgrade)db.exec("ROLLBACK TO legacy_mono_order_upgrade; RELEASE legacy_mono_order_upgrade");
    throw error;
  }
}

// Complete ordinary-row order, including retained historical rows until an
// actual item writeback is implemented. No read-side cleanup or sort.
// null means that the complete relative order cannot be established.
export function readLegacyMonoOrder(db,userId){
  if(!Number.isSafeInteger(userId)||userId<1)throw Error("無效的帳號");
  if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='legacy_mono_order'").get())return null;
  const rows=db.prepare(`SELECT i.id,o.position FROM legacy_inventory_items i
    LEFT JOIN legacy_mono_order o ON o.item_id=i.id WHERE i.user_id=?`).all(userId);
  if(rows.some(r=>!Number.isSafeInteger(r.position)||r.position<1)||
     new Set(rows.map(r=>r.position)).size!==rows.length)return null;
  return rows.sort((a,b)=>a.position-b.position).map(r=>r.id);
}

// basic.cgi::item L2120-2151 and L2214-2222, ordinary 33-field rows only.
// Rows must be supplied in the complete prior mono.cgi order. The original
// converts received food in the aliased $data before sorting other categories.
// The usage overlay represents current f21/f26 for the count-unit source.
// This is a writeback plan, not a snapshot or a public item action.
const equipmentCategories=new Set(["武器","防具","魔法","御守"]);
const readNumber=(value)=>typeof value==="string"&&/^(?:[0-9]+)?$/.test(value)&&
  Number.isSafeInteger(Number(value))?Number(value):null;
export function planLegacyMonoItemWriteback(rows,now){
  if(!Array.isArray(rows)||!Number.isSafeInteger(now)||now<0)return null;
  const seen=new Set(), gifts=[], others=[];
  const seconds=Math.floor(now/1000);
  for(const row of rows){
    let f;
    try{f=JSON.parse(row.raw_fields_json);}catch{return null;}
    if(!Number.isSafeInteger(row.id)||row.id<1||seen.has(row.id)||
       !Array.isArray(f)||f.length!==33||f.some(v=>typeof v!=="string")||
       !f[0]||f[0]!==row.category||f[1]!==row.original_name||
       f[22]!==row.durability_unit||equipmentCategories.has(f[0]))return null;
    seen.add(row.id);
    const initial=readNumber(f[21]),interval=readNumber(f[23]),
      purchased=readNumber(f[30]),storedLast=readNumber(f[26]);
    if(initial===null||initial!==row.durability||interval===null||
       purchased===null||storedLast===null)return null;
    if(f[22]!=="回"&&f[22]!=="日")return null;
    if(f[22]==="日"&&(purchased<=0||purchased!==row.purchased_at))return null;
    const durability=f[22]==="回"?(row.web_remaining??initial):initial;
    const lastMs=row.last_used_at_ms??storedLast*1000;
    if(!Number.isSafeInteger(durability)||durability<0||
       !Number.isSafeInteger(lastMs)||lastMs<0)return null;
    const until=Math.floor(lastMs/1000)+interval*60;
    if(!Number.isSafeInteger(until))return null;
    let category=f[0];
    if(category==="ギフト商品"&&f[9].includes("食料品"))category="食料品";
    if(category==="ギフト商品"&&f[9].includes("ファ"))category="ファーストフード";
    const expired=f[22]==="日"&&initial-Math.trunc((seconds-purchased)/86400)<=0;
    const exhausted=durability<=0&&until<seconds;
    const item={itemId:row.id,category,previousCategory:f[0],durability,remove:expired||exhausted};
    (category==="ギフト商品"?gifts:others).push(item);
  }
  // Stable sort retains the prior relative order, including equal f21/f0.
  gifts.sort((a,b)=>a.durability-b.durability);
  others.sort((a,b)=>Buffer.compare(Buffer.from(a.category,"utf8"),Buffer.from(b.category,"utf8")));
  const sorted=[...gifts,...others];
  return {kept:sorted.filter(x=>!x.remove),removed:sorted.filter(x=>x.remove)};
}

// Only the actual sendGift path writes this origin, the zero received price
// and these exact food markers. Do not broaden arbitrary archived food effects.
// The category may already have been restored by a prior explicit item writeback.
export function receivedGiftFoodCategory(row,raw){
  if(row.original_id!=="__web_gift__"||row.durability_unit!=="回"||
     raw[9]!==row.effect||raw[31]!=="0")return null;
  const parts=raw[9].split(",");
  const marker=parts.length===1?parts[0]:
    parts.length===3&&/^\d+$/.test(parts[1])?parts[2]:null;
  const category=marker==="食料品"?"食料品":marker==="ファ"?"ファーストフード":null;
  return category&&(row.category==="ギフト商品"||row.category===category)?category:null;
}

// Explicit transaction-compatible writeback. No passive snapshot mutation,
// no caller-supplied order, no physical cleanup or imported archive mutation.
export function persistLegacyMonoSortOnly(db,userId,now){
  return persistOrdinaryItemOrder(db,userId,now,false);
}
export function persistLegacyMonoGiftClassificationAndSort(db,userId,now){
  return persistOrdinaryItemOrder(db,userId,now,true);
}
// Explicit item-view writeback candidate: only reviewed ordinary purchase
// removals, with complete prior order and current usage. No passive GET hook.
// Other origins/special assets remain blocked until their lifecycle is reviewed.
export function persistLegacyMonoItemViewWriteback(db,userId,now){
  return persistOrdinaryItemOrder(db,userId,now,true,true);
}
function cleanupEligible(row,now){
  if(!["__web_retail__","__web_store__"].includes(row.original_id)||
     ["ギフト","ギフト商品"].includes(row.category)||
     ["健康保険","クレジットカード","クーポン"].includes(row.original_name)||
     row.effect==="クレジット")return false;
  // Do not delete while the existing Web millisecond cooldown still holds.
  return !inventoryLife(row,now).visible;
}
function cleanupRowConsistent(row,now){
  const f=JSON.parse(row.raw_fields_json); // already checked by the plan
  const storedLast=readNumber(f[26]),purchased=readNumber(f[30]);
  return Number.isSafeInteger(row.source_line)&&row.source_line>0&&
    f[9]===row.effect&&storedLast!==null&&storedLast===(row.last_used_at??0)&&
    purchased!==null&&purchased===(row.purchased_at??0)&&purchased<=Math.floor(now/1000)&&
    (row.web_remaining==null||(Number.isSafeInteger(row.web_remaining)&&
      row.web_remaining>=0&&row.web_remaining<=row.durability))&&
    (row.last_used_at_ms==null||(Number.isSafeInteger(row.last_used_at_ms)&&
      row.last_used_at_ms>=storedLast*1000&&row.last_used_at_ms<=now));
}
function persistOrdinaryItemOrder(db,userId,now,allowGiftClassification,allowCleanup=false){
  db.exec("SAVEPOINT legacy_mono_sort");
  try{
    const ids=readLegacyMonoOrder(db,userId);
    let result=null;
    if(ids!==null){
      const usage=db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='legacy_item_usage'").get();
      const rows=usage?db.prepare(`SELECT i.*,u.remaining AS web_remaining,u.last_used_at_ms
        FROM legacy_inventory_items i LEFT JOIN legacy_item_usage u
        ON u.user_id=i.user_id AND u.source_line=i.source_line WHERE i.user_id=?`).all(userId):
        db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=?").all(userId);
      const byId=new Map(rows.map(r=>[r.id,r]));
      const known=new Set(APPEND_ORIGINS.match(/'([^']+)'/g).map(s=>s.slice(1,-1)));
      if(ids.every(id=>known.has(byId.get(id)?.original_id))){
        const plan=planLegacyMonoItemWriteback(ids.map(id=>byId.get(id)),now);
        const clean=plan&&allowCleanup&&db.prepare("PRAGMA foreign_keys").get().foreign_keys===1&&
          rows.every(r=>cleanupRowConsistent(r,now))&&
          plan.removed.every(x=>cleanupEligible(byId.get(x.itemId),now));
        if(plan&&(allowCleanup?clean:plan.removed.length===0)&&plan.kept.every(x=>{
          if(x.category===x.previousCategory)return true;
          if(!allowGiftClassification||x.previousCategory!=="ギフト商品")return false;
          const row=byId.get(x.itemId);
          return receivedGiftFoodCategory(row,JSON.parse(row.raw_fields_json))===x.category;
        })){
          const classify=db.prepare("UPDATE legacy_inventory_items SET category=?,raw_fields_json=? WHERE id=? AND user_id=? AND category=?");
          for(const x of plan.kept){
            if(x.category===x.previousCategory)continue;
            const fields=JSON.parse(byId.get(x.itemId).raw_fields_json);
            fields[0]=x.category;
            if(classify.run(x.category,JSON.stringify(fields),x.itemId,userId,x.previousCategory).changes!==1)
              throw Error("受贈食品分類寫回失敗");
          }
          const remove=db.prepare("DELETE FROM legacy_inventory_items WHERE user_id=? AND id=? AND source_line=?");
          for(const x of plan.removed){
            const r=byId.get(x.itemId);
            // Usage and ordering metadata cascade; purchase/use receipts and
            // the identity high-water remain as historical references.
            if(remove.run(userId,r.id,r.source_line).changes!==1)throw Error("持有物清掃失敗");
          }
          const update=db.prepare("UPDATE legacy_mono_order SET position=? WHERE item_id=?");
          const kept=plan.kept.map(x=>x.itemId);
          kept.forEach((id,i)=>{if(update.run(i+1,id).changes!==1)throw Error("持有物行序寫回失敗");});
          result=allowCleanup?{kept,removed:plan.removed.map(x=>x.itemId)}:kept;
        }
      }
    }
    db.exec("RELEASE legacy_mono_sort");
    return result;
  }catch(error){
    db.exec("ROLLBACK TO legacy_mono_sort; RELEASE legacy_mono_sort");
    throw error;
  }
}
