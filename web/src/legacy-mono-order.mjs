// Persistent mono.cgi ordinary-row order metadata, not another inventory store.
// No historical backfill: existing Web source_line namespaces and global IDs
// cannot establish the original order. Unknown rows stay unknown.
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
