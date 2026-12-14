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
  const recorded=db.prepare("SELECT max_seen_line FROM legacy_inventory_identity WHERE user_id=?").get(userId)?.max_seen_line??0;
  // recipient_user_id is a numeric receipt reference, not a foreign key.
  // Even when an account ID is reused, never let an old send receipt alias a
  // newly allocated row in that numeric namespace. This is not proof of ownership.
  if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='gift_events'").get())return recorded;
  const recipient=db.prepare(`
    SELECT COALESCE(MAX(g.result_source_line),0) n FROM gift_events g
    JOIN users u ON u.id=g.recipient_user_id
    WHERE g.recipient_user_id=? AND g.action='send'
      AND typeof(g.result_source_line)='integer' AND g.result_source_line BETWEEN 1 AND ${MAX_LINE}
  `).get(userId).n;
  return Math.max(recorded,recipient);
}

// Fixed, source-reviewed receipt fields. No arbitrary recursive JSON search:
// other integers (purchase IDs, money, account IDs, gear IDs) are not item lines.
const validJson=column=>`CASE WHEN json_valid(${column}) THEN ${column} ELSE '{}' END`;
const integerJson=(doc,path)=>`CASE WHEN json_type(${doc},'${path}')='integer' THEN json_extract(${doc},'${path}') END`;
const result=validJson("result_json"), effects=validJson("effects_json");
const eventArray=path=>{
  const array=`CASE WHEN json_type(${effects},'${path}')='array' THEN json_extract(${effects},'${path}') ELSE '[]' END`;
  const object="CASE WHEN entry.type='object' THEN entry.value ELSE '{}' END";
  return `SELECT e.user_id,${integerJson(object,"$.sourceLine")} FROM character_events e,json_each(${array}) entry`;
};
const receiptReferences=[
  "SELECT user_id,source_line AS line FROM legacy_item_use_history",
  "SELECT user_id,source_line FROM retail_purchases",
  "SELECT user_id,card_source_line FROM retail_purchases WHERE payment='bank'",
  "SELECT buyer_user_id,source_line FROM player_shop_sales",
  "SELECT buyer_user_id,card_source_line FROM player_shop_sales WHERE payment='bank'",
  "SELECT user_id,source_line FROM gift_events WHERE action IN ('convert','send')",
  "SELECT user_id,result_source_line FROM gift_events WHERE action='convert'",
  // Preserve a numeric recipient reference conservatively, not an inferred
  // historical account identity. Missing recipients do not create accounts.
  "SELECT recipient_user_id,result_source_line FROM gift_events WHERE action='send'",
  "SELECT user_id,source_line FROM coupon_redemptions",
  "SELECT user_id,source_line FROM crafting_transactions",
  "SELECT user_id,inventory_source_line FROM arcade_treasure_rounds WHERE kind='inventory'",
  "SELECT user_id,source_line FROM fishing_transactions WHERE action IN ('cast','sell')",
  `SELECT user_id,${integerJson(result,"$.sourceLine")} FROM fishing_transactions WHERE action='buy'`,
  `SELECT user_id,${integerJson(result,"$.catchSourceLine")} FROM fishing_transactions WHERE action='cast'`,
  "SELECT user_id,source_line FROM recycle_transactions WHERE action IN ('sell','buy')",
  "SELECT seller_user_id,source_line FROM recycle_listings",
  "SELECT user_id,vehicle_source_line FROM arcade_road_trips",
  `SELECT user_id,${integerJson(result,"$.reward.sourceLine")} FROM b_league_battles`,
  `SELECT user_id,${integerJson(result,"$.reward.sourceLine")} FROM osaka_battles`,
  `SELECT user_id,${integerJson(effects,"$.item.sourceLine")} FROM character_events`,
  `SELECT user_id,${integerJson(effects,"$.extraItem.sourceLine")} FROM character_events`,
  eventArray("$.items"),eventArray("$.santaFightItem.items"),eventArray("$.riverItem.items")
];

// Run after the actual receipt schemas and their existing upgrades are ready.
// Reserve only surviving valid references, without changing any receipt, item,
// order or account. This cannot reconstruct previously lost history.
export function reserveLegacyInventoryReceiptHistory(db){
  db.exec("SAVEPOINT legacy_inventory_receipt_reservations");
  try{
    const references=[...receiptReferences];
    if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='inventory_direct_sales'").get())
      references.push("SELECT user_id,source_line FROM inventory_direct_sales");
    if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='inventory_direct_sale_forms'").get())
      references.push("SELECT s.user_id,f.form_source_line FROM inventory_direct_sales s JOIN inventory_direct_sale_forms f ON f.sale_id=s.id");
    db.exec(`
      INSERT INTO legacy_inventory_identity(user_id,max_seen_line)
      SELECT u.id,MAX(r.line) FROM (
        ${references.join("\nUNION ALL\n")}
      ) r JOIN users u ON u.id=r.user_id
      WHERE typeof(r.line)='integer' AND r.line BETWEEN 1 AND ${MAX_LINE}
      GROUP BY u.id
      ON CONFLICT(user_id) DO UPDATE SET max_seen_line=MAX(max_seen_line,excluded.max_seen_line);
    `);
    db.exec("RELEASE legacy_inventory_receipt_reservations");
  }catch(error){
    db.exec("ROLLBACK TO legacy_inventory_receipt_reservations; RELEASE legacy_inventory_receipt_reservations");
    throw error;
  }
}
