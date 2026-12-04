// Identity reservation metadata only. Never use this value as mono.cgi row order,
// item ownership, durability, price, or evidence of a previously missing receipt.
// Existing absent rows cannot be reconstructed by this forward recording step.
const MAX_LINE=Number.MAX_SAFE_INTEGER;

export function initLegacyInventoryIdentity(db){
  db.exec("SAVEPOINT legacy_inventory_identity_init");
  try{
    db.exec(`
      CREATE TABLE IF NOT EXISTS legacy_inventory_identity(
        user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        max_seen_line INTEGER NOT NULL CHECK(typeof(max_seen_line)='integer' AND max_seen_line>0 AND max_seen_line<=${MAX_LINE})
      );
      INSERT INTO legacy_inventory_identity(user_id,max_seen_line)
      SELECT user_id,MAX(source_line) FROM legacy_inventory_items
      WHERE typeof(source_line)='integer' AND source_line BETWEEN 1 AND ${MAX_LINE}
      GROUP BY user_id
      ON CONFLICT(user_id) DO UPDATE SET max_seen_line=MAX(max_seen_line,excluded.max_seen_line);
      CREATE TRIGGER IF NOT EXISTS legacy_inventory_identity_insert
      AFTER INSERT ON legacy_inventory_items
      WHEN typeof(NEW.source_line)='integer' AND NEW.source_line BETWEEN 1 AND ${MAX_LINE}
      BEGIN
        INSERT INTO legacy_inventory_identity(user_id,max_seen_line)
        VALUES(NEW.user_id,NEW.source_line)
        ON CONFLICT(user_id) DO UPDATE SET max_seen_line=MAX(max_seen_line,excluded.max_seen_line);
      END;
      CREATE TRIGGER IF NOT EXISTS legacy_inventory_identity_move
      AFTER UPDATE OF user_id,source_line ON legacy_inventory_items
      WHEN typeof(NEW.source_line)='integer' AND NEW.source_line BETWEEN 1 AND ${MAX_LINE}
      BEGIN
        INSERT INTO legacy_inventory_identity(user_id,max_seen_line)
        VALUES(NEW.user_id,NEW.source_line)
        ON CONFLICT(user_id) DO UPDATE SET max_seen_line=MAX(max_seen_line,excluded.max_seen_line);
      END;
    `);
    db.exec("RELEASE legacy_inventory_identity_init");
  }catch(error){
    db.exec("ROLLBACK TO legacy_inventory_identity_init; RELEASE legacy_inventory_identity_init");
    throw error;
  }
}

export function legacyInventorySeenLine(db,userId){
  if(!Number.isSafeInteger(userId)||userId<1)throw Error("無效的持有物身份帳號");
  return db.prepare("SELECT max_seen_line FROM legacy_inventory_identity WHERE user_id=?").get(userId)?.max_seen_line??0;
}
