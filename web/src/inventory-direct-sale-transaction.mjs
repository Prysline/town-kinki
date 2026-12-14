// Candidate ordinary item_do transaction, not recycle/player-shop resale.
// Internal service only. HTTP actor, original form reachability, and remaining
// lifecycle/origin contracts must be established before any public action.
import {readLegacyMonoOrder,planLegacyMonoItemWriteback,persistLegacyMonoItemViewWriteback} from "./legacy-mono-order.mjs";
import {resolvePurchasedDirectSaleCandidate,resolvePurchasedDirectSaleFormCandidate,inspectPurchasedDirectSaleFormTargetCandidate} from "./inventory-direct-sale-retail.mjs";
import {MEAL_COOLDOWN_MS} from "./dining.mjs";
import {clearExhaustedCouponOnInventoryOpen} from "./inventory-life.mjs";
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

// Only dual-identity receipts have a companion row. The existing receipt's
// item_id/source_line still identify the actual removed row, never the form.
const dualSaleSchema=`
    CREATE TABLE IF NOT EXISTS inventory_direct_sale_forms(
      sale_id INTEGER PRIMARY KEY REFERENCES inventory_direct_sales(id) ON DELETE CASCADE,
      form_item_id INTEGER NOT NULL CHECK(form_item_id>0),
      form_source_line INTEGER NOT NULL CHECK(form_source_line>0)
    );
  `;

export function initInventoryDirectSaleTables(db){
  const previous=db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='inventory_direct_sales'").get();
  // A13.74's unmerged candidate may already have been opened. Rebuild only
  // that known positive-only schema, preserving receipts and the ID sequence.
  if(!previous?.sql?.includes("CHECK(amount>0)")){
    db.exec(saleSchema+dualSaleSchema);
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
    db.exec(dualSaleSchema);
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

function ordinaryMealDeadline(db,userId,now){
  const lastMeal=db.prepare("SELECT last_meal_at FROM characters WHERE user_id=?").get(userId)?.last_meal_at;
  const deadline=lastMeal===0?0:lastMeal+MEAL_COOLDOWN_MS;
  if(!Number.isSafeInteger(lastMeal)||lastMeal<0||lastMeal>now||
     !Number.isSafeInteger(deadline))throw Error("本人食事時間尚未核證");
  return deadline;
}

// Read-only owner projection: exactly the same complete stored order and
// ordinary form gate as the POST. Never settle, sort, clean or grant a sale.
// The transaction repeats all checks after its actor hook.
export function listOrdinaryInventorySaleForms(db,userId,now){
  if(!positive(userId)||!positive(now))throw Error("無效本人持有物查詢");
  const mealCooldownUntilMs=ordinaryMealDeadline(db,userId,now);
  const rows=completeOrdinaryRows(db,userId,now);
  return rows.flatMap(row=>{
    const {id:itemId,source_line:sourceLine,original_name:name,category}=row;
    const selection=resolvePurchasedDirectSaleFormCandidate({rows,userId,now,itemId,sourceLine,name,category,mealCooldownUntilMs});
    if(selection.status!=="sold"||selection.selected?.itemId!==itemId||
       selection.selected?.sourceLine!==sourceLine||!Number.isSafeInteger(selection.quote?.price)||selection.quote.price<0)return [];
    return [{itemId,sourceLine,name,category,amount:selection.quote.price}];
  });
}

// Separate projection for the original hidden zero-durability target.
// It does not change or grant permission to act on the visible form.
export function listOrdinaryInventoryConfirmedTargets(db,userId,now){
  if(!positive(userId)||!positive(now))throw Error("無效本人持有物查詢");
  const mealCooldownUntilMs=ordinaryMealDeadline(db,userId,now);
  const rows=completeOrdinaryRows(db,userId,now);
  return rows.flatMap(row=>{
    const {id:itemId,source_line:sourceLine,original_name:name,category}=row;
    const selection=inspectPurchasedDirectSaleFormTargetCandidate({rows,userId,now,itemId,sourceLine,name,category,mealCooldownUntilMs});
    if(selection.status!=="requires-explicit-target"||
       selection.form?.itemId!==itemId||selection.form?.sourceLine!==sourceLine||
       selection.quote?.remaining!==0||selection.quote?.price!==0)return [];
    return [{itemId,sourceLine,name,category,targetItemId:selection.selected.itemId,targetSourceLine:selection.selected.sourceLine,amount:0}];
  });
}

// Explicit item-view preparation, not a GET/read-side repair or a sale.
// Keep original item-page writeback and both sale projections in one savepoint.
// Unknown lifecycle/origin stays closed; a failed projection must not leave
// partial deletion, classification or order updates behind. The future shared
// inventory/open HTTP action must supply the authenticated actor and clock.
export function prepareOrdinaryInventorySaleForms(db,userId,now){
  if(!positive(userId)||!positive(now)||db.prepare("PRAGMA foreign_keys").get().foreign_keys!==1)
    throw Error("無效本人持有物開啟請求");
  db.exec("SAVEPOINT ordinary_sale_item_view");
  try{
    ordinaryMealDeadline(db,userId,now);
    const writeback=persistLegacyMonoItemViewWriteback(db,userId,now);
    if(writeback===null)throw Error("原版物品頁寫回尚未完整核證");
    const items=listOrdinaryInventorySaleForms(db,userId,now);
    const confirmedTargets=listOrdinaryInventoryConfirmedTargets(db,userId,now);
    db.exec("RELEASE ordinary_sale_item_view");
    return {writeback,items,confirmedTargets};
  }catch(error){
    db.exec("ROLLBACK TO ordinary_sale_item_view; RELEASE ordinary_sale_item_view");
    throw error;
  }
}

// Compose the already formal inventory/open contract with the reviewed
// ordinary item-page writeback, without adding a second route or sale.
// A null writeback is an unproven ordinary inventory, not a failure of
// the independently supported coupon ledger. A real write fault rolls
// back both writes. Sale projections remain separate read-only GETs.
export function openInventoryWithOrdinaryWriteback(db,userId,now){
  if(!positive(userId)||!positive(now)||now<1000||db.prepare("PRAGMA foreign_keys").get().foreign_keys!==1)
    throw Error("無效本人持有物開啟請求");
  db.exec("SAVEPOINT inventory_open_with_ordinary");
  try{
    const result=clearExhaustedCouponOnInventoryOpen(db,userId,now);
    persistLegacyMonoItemViewWriteback(db,userId,now);
    db.exec("RELEASE inventory_open_with_ordinary");
    return result;
  }catch(error){
    db.exec("ROLLBACK TO inventory_open_with_ordinary; RELEASE inventory_open_with_ordinary");
    throw error;
  }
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
// Separate internal entry: both identities must be explicitly supplied.
// Never call this from the ordinary form route or infer the target from a
// client-selected name. The exact source choice is rechecked after actor
// settlement in the write transaction. Only the separate explicit-confirmation
// route may call this entry; the normal form never gains this permission.
export function sellOrdinaryInventoryConfirmedTargetCandidate(db,userId,args){
  return sellOrdinaryInventoryInternal(db,userId,args,true,true);
}
function sellOrdinaryInventoryInternal(db,userId,{itemId,sourceLine,name,category,requestId,day,now,targetItemId,targetSourceLine}={},requireForm,confirmedTarget=false){
  if(!positive(userId)||!positive(itemId)||!positive(sourceLine)||!positive(now)||
     typeof requestId!=="string"||!REQUEST.test(requestId)||
     typeof day!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(day)||
     typeof name!=="string"||!name||typeof category!=="string"||!category||
     db.prepare("PRAGMA foreign_keys").get().foreign_keys!==1)
    throw Error("無效普通持有物出售請求");
  if(confirmedTarget&&(!positive(targetItemId)||!positive(targetSourceLine)||
     targetItemId===itemId||targetSourceLine===sourceLine))
    throw Error("須提供不同的表單與原版實際目標身份");
  const soldItemId=confirmedTarget?targetItemId:itemId;
  const soldSourceLine=confirmedTarget?targetSourceLine:sourceLine;
  db.exec("BEGIN IMMEDIATE");
  try{
    const past=db.prepare("SELECT * FROM inventory_direct_sales WHERE user_id=? AND request_id=?").get(userId,requestId);
    const result=(amount,replayed)=>({itemId:soldItemId,sourceLine:soldSourceLine,name,category,amount,replayed,
      ...(confirmedTarget?{form:{itemId,sourceLine}}:{})});
    if(past){
      const form=db.prepare("SELECT form_item_id,form_source_line FROM inventory_direct_sale_forms WHERE sale_id=?").get(past.id);
      if(Boolean(form)!==confirmedTarget||
         (form&&(form.form_item_id!==itemId||form.form_source_line!==sourceLine))||
         past.item_id!==soldItemId||past.source_line!==soldSourceLine||past.name!==name||past.category!==category)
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
      const deadline=ordinaryMealDeadline(db,userId,now);
      selection=(confirmedTarget?inspectPurchasedDirectSaleFormTargetCandidate:resolvePurchasedDirectSaleFormCandidate)({...selectedArgs,mealCooldownUntilMs:deadline});
    }else selection=resolvePurchasedDirectSaleCandidate(selectedArgs);
    if(confirmedTarget){
      if(selection.status!=="requires-explicit-target"||
         selection.form.itemId!==itemId||selection.form.sourceLine!==sourceLine||
         selection.selected.itemId!==soldItemId||selection.selected.sourceLine!==soldSourceLine||
         selection.quote.remaining!==0||selection.quote.price!==0)
        throw Error("原版實際目標已變更或尚未核證");
    }else if(selection.status!=="sold")throw Error("普通出售拒絕："+selection.status);
    const amount=selection.quote.price;
    if(!Number.isSafeInteger(amount)||amount<0)throw Error("出售金額尚未核證");
    const char=db.prepare("SELECT money FROM characters WHERE user_id=?").get(userId);
    if(!Number.isSafeInteger(char.money)||char.money<0||char.money>Number.MAX_SAFE_INTEGER-amount)
      throw Error("出售收入超出安全範圍");
    if(db.prepare("DELETE FROM legacy_inventory_items WHERE user_id=? AND id=? AND source_line=?")
        .run(userId,soldItemId,soldSourceLine).changes!==1)
      throw Error("本人持有物已不存在");
    if(db.prepare("UPDATE characters SET money=money+? WHERE user_id=? AND money=?")
        .run(amount,userId,char.money).changes!==1)
      throw Error("出售現金寫回失敗");
    refreshBankTaxSnapshot(db,userId,day);
    const receipt=db.prepare(`INSERT INTO inventory_direct_sales(user_id,request_id,item_id,source_line,name,category,amount,created_at)
      VALUES(?,?,?,?,?,?,?,?)`).run(userId,requestId,soldItemId,soldSourceLine,name,category,amount,now);
    if(confirmedTarget)
      db.prepare("INSERT INTO inventory_direct_sale_forms(sale_id,form_item_id,form_source_line) VALUES(?,?,?)")
        .run(receipt.lastInsertRowid,itemId,sourceLine);
    db.exec("COMMIT");
    return result(amount,false);
  }catch(error){db.exec("ROLLBACK");throw error;}
}
