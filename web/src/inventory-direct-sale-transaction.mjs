// Candidate ordinary item_do transaction, not recycle/player-shop resale.
// Internal service only. HTTP actor, original form reachability, and remaining
// lifecycle/origin contracts must be established before any public action.
import {readLegacyMonoOrder,planLegacyMonoItemWriteback} from "./legacy-mono-order.mjs";
import {resolvePurchasedDirectSaleCandidate,resolvePurchasedDirectSaleFormCandidate} from "./inventory-direct-sale-retail.mjs";
import {MEAL_COOLDOWN_MS} from "./dining.mjs";
import {settleActorBankInterestInTransaction,refreshBankTaxSnapshot} from "./banking.mjs";

const REQUEST=/^[A-Za-z0-9_-]{8,80}$/;
const positive=n=>Number.isSafeInteger(n)&&n>0;
// Recycle purchase and treasure grants have reviewed append/in-place and stored f31 contracts.
// Ordinary sale is not a return to the recycle shelf or a new treasure draw.
// The quote adapter still rejects any treasure row outside the verified count-unit, 無 effect path.
// Fishing contributes its verified append/in-place order; only purchased bait has a reviewed numeric quote.
// A catch with blank f31 stays a non-saleable row in this candidate, not a market-price or zero-price sale.
// Gift conversion and receipt have reviewed in-place / append order. The
// quote still rejects unsent gifts, food, special assets and nonzero receipt prices.
// Crafting has a verified append/in-place order. Six explicit zero-price
// recipes are quotable, including ice cream under the separate food form gate.
const ordinaryOrigins=new Set(["__web_retail__","__web_store__","__web_recycle__","__web_treasure__","__web_fishing__","__web_gift__","__web_crafting__"]);

const saleSchema=`
    CREATE TABLE IF NOT EXISTS inventory_direct_sales(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      request_id TEXT NOT NULL,item_id INTEGER NOT NULL,source_line INTEGER NOT NULL,
      name TEXT NOT NULL,category TEXT NOT NULL,amount INTEGER NOT NULL CHECK(amount>=0),
      created_at INTEGER NOT NULL,UNIQUE(user_id,request_id)
    );
  `;

export function initInventoryDirectSaleTables(db){
  const previous=db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='inventory_direct_sales'").get();
  // A13.74's unmerged candidate may already have been opened. Rebuild only
  // that known positive-only schema, preserving receipts and the ID sequence.
  if(!previous?.sql?.includes("CHECK(amount>0)")){
    db.exec(saleSchema);
    return;
  }
  db.exec("SAVEPOINT inventory_direct_sales_zero_upgrade");
  try{
    const seq=db.prepare("SELECT seq FROM sqlite_sequence WHERE name='inventory_direct_sales'").get()?.seq??0;
    db.exec("ALTER TABLE inventory_direct_sales RENAME TO inventory_direct_sales_positive_old");
    db.exec(saleSchema);
    db.exec(`INSERT INTO inventory_direct_sales(id,user_id,request_id,item_id,source_line,name,category,amount,created_at)
      SELECT id,user_id,request_id,item_id,source_line,name,category,amount,created_at
      FROM inventory_direct_sales_positive_old;
      DROP TABLE inventory_direct_sales_positive_old;`);
    const current=db.prepare("SELECT seq FROM sqlite_sequence WHERE name='inventory_direct_sales'").get();
    if(seq>(current?.seq??0)){
      if(current)db.prepare("UPDATE sqlite_sequence SET seq=? WHERE name='inventory_direct_sales'").run(seq);
      else db.prepare("INSERT INTO sqlite_sequence(name,seq) VALUES('inventory_direct_sales',?)").run(seq);
    }
    db.exec("RELEASE inventory_direct_sales_zero_upgrade");
  }catch(error){
    db.exec("ROLLBACK TO inventory_direct_sales_zero_upgrade; RELEASE inventory_direct_sales_zero_upgrade");
    throw error;
  }
}

function completeOrdinaryRows(db,userId,now){
  const ids=readLegacyMonoOrder(db,userId);
  if(ids===null)throw Error("原版持有物完整行序未確認");
  const rows=db.prepare(`SELECT i.*,u.remaining AS web_remaining,u.last_used_at_ms
    FROM legacy_inventory_items i LEFT JOIN legacy_item_usage u
    ON u.user_id=i.user_id AND u.source_line=i.source_line WHERE i.user_id=?`).all(userId);
  const byId=new Map(rows.map(r=>[r.id,r]));
  const ordered=ids.map(id=>byId.get(id));
  if(ordered.length!==rows.length||ordered.some(r=>!r||!ordinaryOrigins.has(r.original_id)))
    throw Error("持有物來源尚未完整核證");
  const plan=planLegacyMonoItemWriteback(ordered,now);
  if(!plan||plan.removed.length||plan.kept.some(x=>x.category!==x.previousCategory))
    throw Error("須先完成原版物品頁寫回");
  // item_do scans the existing stored order, not the view plan's sorted order.
  return ordered;
}

// userId/day/now must come from the trusted actor and game clock, never an
// HTTP body. Selection checks are repeated inside the same write transaction.
export function sellOrdinaryInventoryCandidate(db,userId,args){
  return sellOrdinaryInventoryInternal(db,userId,args,false);
}

// The form-gated internal entry is deliberately separate from the older
// source-transaction oracle. A future HTTP route must use this entry,
// not accept a client flag to bypass form checks.
export function sellOrdinaryInventoryFormCandidate(db,userId,args){
  return sellOrdinaryInventoryInternal(db,userId,args,true);
}
function sellOrdinaryInventoryInternal(db,userId,{itemId,sourceLine,name,category,requestId,day,now}={},requireForm){
  if(!positive(userId)||!positive(itemId)||!positive(sourceLine)||!positive(now)||
     typeof requestId!=="string"||!REQUEST.test(requestId)||
     typeof day!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(day)||
     typeof name!=="string"||!name||typeof category!=="string"||!category||
     db.prepare("PRAGMA foreign_keys").get().foreign_keys!==1)
    throw Error("無效普通持有物出售請求");
  db.exec("BEGIN IMMEDIATE");
  try{
    const past=db.prepare("SELECT * FROM inventory_direct_sales WHERE user_id=? AND request_id=?").get(userId,requestId);
    const result=(amount,replayed)=>({itemId,sourceLine,name,category,amount,replayed});
    if(past){
      if(past.item_id!==itemId||past.source_line!==sourceLine||past.name!==name||past.category!==category)
        throw Error("出售請求編號已用於其他物品");
      db.exec("COMMIT");
      return result(past.amount,true);
    }
    if(!db.prepare("SELECT 1 FROM characters WHERE user_id=?").get(userId))
      throw Error("請先建立角色");
    // Settle the active actor's prior tax base before any sale cash mutation.
    // Daily hooks can change holdings, so resolve from the actual post-hook
    // state; any rejection or fault rolls back settlement and the sale.
    settleActorBankInterestInTransaction(db,userId,day,now);
    const rows=completeOrdinaryRows(db,userId,now);
    const selectedArgs={rows,userId,name,category,now,itemId,sourceLine};
    let selection;
    if(requireForm){
      const lastMeal=db.prepare("SELECT last_meal_at FROM characters WHERE user_id=?").get(userId)?.last_meal_at;
      const deadline=lastMeal===0?0:lastMeal+MEAL_COOLDOWN_MS;
      if(!Number.isSafeInteger(lastMeal)||lastMeal<0||lastMeal>now||
         !Number.isSafeInteger(deadline))throw Error("本人食事時間尚未核證");
      selection=resolvePurchasedDirectSaleFormCandidate({...selectedArgs,mealCooldownUntilMs:deadline});
    }else selection=resolvePurchasedDirectSaleCandidate(selectedArgs);
    if(selection.status!=="sold")throw Error("普通出售拒絕："+selection.status);
    const amount=selection.quote.price;
    if(!Number.isSafeInteger(amount)||amount<0)throw Error("出售金額尚未核證");
    const char=db.prepare("SELECT money FROM characters WHERE user_id=?").get(userId);
    if(!Number.isSafeInteger(char.money)||char.money<0||char.money>Number.MAX_SAFE_INTEGER-amount)
      throw Error("出售收入超出安全範圍");
    if(db.prepare("DELETE FROM legacy_inventory_items WHERE user_id=? AND id=? AND source_line=?")
        .run(userId,itemId,sourceLine).changes!==1)
      throw Error("本人持有物已不存在");
    if(db.prepare("UPDATE characters SET money=money+? WHERE user_id=? AND money=?")
        .run(amount,userId,char.money).changes!==1)
      throw Error("出售現金寫回失敗");
    refreshBankTaxSnapshot(db,userId,day);
    db.prepare(`INSERT INTO inventory_direct_sales(user_id,request_id,item_id,source_line,name,category,amount,created_at)
      VALUES(?,?,?,?,?,?,?,?)`).run(userId,requestId,itemId,sourceLine,name,category,amount,now);
    db.exec("COMMIT");
    return result(amount,false);
  }catch(error){db.exec("ROLLBACK");throw error;}
}
