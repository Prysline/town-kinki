import {carryInventorySourcePrice} from "./inventory-price-source.mjs";
// gifutoya.cgi::gifutoya_do 與 command.pl::gift_souhu_syori 的本人道具及跨玩家移交。
import { heldInventoryRows,inventoryLife,activeCouponGiftSlots,clearExhaustedCouponRows } from "./inventory-life.mjs";
import {getCouponBalance} from "./events.mjs";
import {transferMailKpointsInTransaction} from "./private-mail.mjs";
// 原版 33 欄 item；舊存檔僅唯讀，Web 新購／收禮的完整交易才可修改。
export const GIFT_SHOP_SYMBOL="ギフト屋";
export const GIFT_CONVERSION_FEE=50000;
export const GIFT_PURCHASED_LIMIT=10;
export const GIFT_RECEIVED_LIMIT=10;
// town_ini.cgi::$mail_hozon_gandosuu=50：收信與寄件備份共用單人保留上限。
export const GIFT_MAIL_LIMIT=50;
const DEFAULT_GIFT_MESSAGE="送給你的禮物";
const VALID_REQUEST=/^[A-Za-z0-9_-]{8,80}$/;
const EDITABLE=new Set(["__web_retail__","__web_gift__","__web_recycle__","__web_store__","__web_resale__"]);
const DAY_MS=86400000;
function requireArgs(userId,requestId,now){
  if(!Number.isSafeInteger(userId)||userId<1||
     typeof requestId!=="string"||!VALID_REQUEST.test(requestId)||
     !Number.isSafeInteger(now)||now<=0)throw new Error("禮品操作格式不正確");
}
// 寄禮收發是收件者／寄件者各自的歷史資料，不應隨「對方」刪帳連帶消失。
// 第46階段將每封信外鍵綁 gift_events：刪除寄件人會連帶刪除收件人的信。
// 新 DB 取消跨帳號的事件刪除外鍵，既有 DB 在啟動時以可回滾交易遷移。
function migrateMailOwnership(db){
  const foreignKeys=db.prepare("PRAGMA foreign_key_list(gift_mail_messages)").all();
  if(!foreignKeys.some(key=>key.table==="gift_events"))return;
  db.exec("BEGIN IMMEDIATE");
  try{
    db.exec([
      "CREATE TABLE gift_mail_messages_v2(",
      "id INTEGER PRIMARY KEY AUTOINCREMENT,",
      "user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,",
      "event_id INTEGER NOT NULL,",
      "direction TEXT NOT NULL CHECK(direction IN ('inbox','sent')),",
      "other_name TEXT NOT NULL,message TEXT NOT NULL,",
      "gift_name TEXT NOT NULL,quantity INTEGER NOT NULL CHECK(quantity>0),",
      "created_at INTEGER NOT NULL,UNIQUE(event_id,direction));",
      "INSERT INTO gift_mail_messages_v2(",
      "id,user_id,event_id,direction,other_name,message,gift_name,quantity,created_at)",
      "SELECT id,user_id,event_id,direction,other_name,message,gift_name,quantity,created_at",
      "FROM gift_mail_messages;",
      "DROP TABLE gift_mail_messages;",
      "ALTER TABLE gift_mail_messages_v2 RENAME TO gift_mail_messages;",
      "CREATE INDEX gift_mail_user_idx",
      "ON gift_mail_messages(user_id,created_at DESC,id DESC);"
    ].join(" "));
    db.exec("COMMIT");
  }catch(error){db.exec("ROLLBACK");throw error;}
}
export function initGiftTables(db){
  db.exec([
    "CREATE TABLE IF NOT EXISTS gift_events(",
    "id INTEGER PRIMARY KEY AUTOINCREMENT,",
    "user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,",
    "request_id TEXT NOT NULL,action TEXT NOT NULL,source_line INTEGER NOT NULL,",
    "quantity INTEGER NOT NULL,recipient_user_id INTEGER,",
    "result_source_line INTEGER NOT NULL,fee INTEGER NOT NULL,",
    "name TEXT NOT NULL,created_at INTEGER NOT NULL,",
    "UNIQUE(user_id,request_id));",
    "CREATE INDEX IF NOT EXISTS gift_events_user_idx ON gift_events(user_id,id);",
    "CREATE TABLE IF NOT EXISTS physical_coupon_sales(",
    "id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,",
    "request_id TEXT NOT NULL,item_id INTEGER NOT NULL,source_line INTEGER NOT NULL,",
    "quantity INTEGER NOT NULL CHECK(quantity>0),created_at INTEGER NOT NULL,UNIQUE(user_id,request_id));",
    "CREATE TABLE IF NOT EXISTS gift_mail_messages(",
    "id INTEGER PRIMARY KEY AUTOINCREMENT,",
    "user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,",
    "event_id INTEGER NOT NULL,",
    "direction TEXT NOT NULL CHECK(direction IN ('inbox','sent')),",
    "other_name TEXT NOT NULL,message TEXT NOT NULL,",
    "gift_name TEXT NOT NULL,quantity INTEGER NOT NULL CHECK(quantity>0),",
    "created_at INTEGER NOT NULL,",
    "UNIQUE(event_id,direction));",
    "CREATE INDEX IF NOT EXISTS gift_mail_user_idx",
    "ON gift_mail_messages(user_id,created_at DESC,id DESC);"
  ].join(" "));
  // 既有第37階段交易表保留舊資料，新增請求文字比對避免同一 ID 偷換信件。
  if(!db.prepare("PRAGMA table_info(gift_events)").all().some(c=>c.name==="message"))
    db.exec("ALTER TABLE gift_events ADD COLUMN message TEXT NOT NULL DEFAULT ''");
  if(!db.prepare("PRAGMA table_info(gift_events)").all().some(c=>c.name==="kpoint_amount"))
    db.exec("ALTER TABLE gift_events ADD COLUMN kpoint_amount INTEGER NOT NULL DEFAULT 0 CHECK(kpoint_amount>=0)");
  migrateMailOwnership(db);
}
function giftMessage(message){
  if(message===undefined)return DEFAULT_GIFT_MESSAGE; // 相容已存在、不含訊息欄的舊版 Web API
  if(typeof message!=="string"||!message.trim()||message.length>1000)
    throw new Error("寄禮訊息必須為 1～1,000 字元的非空文字");
  return message.trim();
}
function recordGiftMail(db,eventId,sender,recipient,itemName,quantity,message,now,kpointAmount=0){
  const insert=db.prepare([
    "INSERT INTO gift_mail_messages(user_id,event_id,direction,other_name,",
    "message,gift_name,quantity,created_at) VALUES(?,?,?,?,?,?,?,?)"
  ].join(" "));
  insert.run(recipient.user_id,eventId,"inbox",sender.name,message,itemName,quantity,now);
  insert.run(sender.user_id,eventId,"sent",recipient.name,message,itemName,quantity,now);
  if(kpointAmount&&db.prepare("UPDATE gift_mail_messages SET kpoint_amount=? WHERE event_id=?").run(kpointAmount,eventId).changes!==2)
    throw new Error("K 點附信副本寫入失敗");
  // 原版按每位角色單一 mail.cgi 檔保存收件＋寄件（合計 50 筆）。
  const prune=db.prepare([
    "DELETE FROM gift_mail_messages WHERE user_id=? AND id NOT IN (",
    "SELECT id FROM gift_mail_messages WHERE user_id=?",
    "ORDER BY created_at DESC,id DESC LIMIT ?)"
  ].join(" "));
  for(const userId of [sender.user_id,recipient.user_id])
    prune.run(userId,userId,GIFT_MAIL_LIMIT);
}
function sourceRow(db,userId,sourceLine){
  return db.prepare([
    "SELECT i.*,u.remaining AS used_remaining,u.last_used_at_ms AS used_at_ms FROM legacy_inventory_items i",
    "LEFT JOIN legacy_item_usage u ON u.user_id=i.user_id AND u.source_line=i.source_line",
    "WHERE i.user_id=? AND i.source_line=?"
  ].join(" ")).get(userId,sourceLine);
}
function rawFields(row){
  if(!row||!EDITABLE.has(row.original_id))throw new Error("只能操作本人由 Web 購買或收到的物品，原版匯入檔保持唯讀");
  let f;try{f=JSON.parse(row.raw_fields_json);}catch{}
  if(!Array.isArray(f)||f.length!==33||f[0]!==row.category||
     f[1]!==row.original_name||f[9]!==row.effect||
     f[21]!==String(row.durability)||f[22]!==row.durability_unit)
    throw new Error("持有物原版 33 欄資料不一致，拒絕改寫");
  return f;
}
function rest(row,now){
  if(row.durability_unit==="日"){
    if(!Number.isSafeInteger(row.purchased_at)||row.purchased_at<=0)return 0;
    const spent=Math.max(0,Math.floor((Math.floor(now/1000)-row.purchased_at)/86400));
    return Math.max(0,row.durability-spent);
  }
  if(row.durability_unit==="回")return Math.max(0,row.used_remaining??row.durability);
  return 0;
}
function nextLine(db,userId){
  const max=db.prepare("SELECT COALESCE(MAX(source_line),0) AS n FROM legacy_inventory_items WHERE user_id=?").get(userId).n;
  const next=Math.max(3000000,max+1);
  if(!Number.isSafeInteger(next))throw new Error("禮品物品流水號超出範圍");
  return next;
}
function countCategory(db,userId,category,now){
  return heldInventoryRows(db,userId,now).filter(row=>
    row.category===category&&inventoryLife(row,now).remaining>0).length;
}

function addItem(db,userId,line,origin,fields,now,resaleSourcePrice=null){
  if(resaleSourcePrice!==null&&(!Number.isSafeInteger(resaleSourcePrice)||resaleSourcePrice<0))
    throw Error("禮品原始價格來源不正確");
  db.prepare([
    "INSERT INTO legacy_inventory_items(user_id,original_id,source_line,category,original_name,",
    "effect,durability,durability_unit,purchased_at,last_used_at,raw_fields_json,resale_source_price)",
    "VALUES(?,?,?,?,?,?,?,?,?,?,?,?)"
  ].join(" ")).run(userId,origin,line,fields[0],fields[1],fields[9],
    Number(fields[21]),fields[22],Number(fields[30]),0,JSON.stringify(fields),resaleSourcePrice);
}
function updateItem(db,row,fields,purchasedAt=row.purchased_at){
  db.prepare([
    "UPDATE legacy_inventory_items SET category=?,effect=?,durability=?,",
    "purchased_at=?,raw_fields_json=? WHERE user_id=? AND source_line=?"
  ].join(" ")).run(fields[0],fields[9],Number(fields[21]),purchasedAt,
    JSON.stringify(fields),row.user_id,row.source_line);
  // 道具已使用多少次由 Web 表保存；拆分／轉贈之後更新剩餘數。
  if(row.durability_unit==="回"){
    db.prepare("UPDATE legacy_item_usage SET remaining=? WHERE user_id=? AND source_line=?")
      .run(Number(fields[21]),row.user_id,row.source_line);
  }
}
function transact(db,userId,requestId,now,action,sourceLine,quantity,toUserId,work,message="",couponSource=false,kpointAmount=0){
  requireArgs(userId,requestId,now);
  if(!Number.isSafeInteger(kpointAmount)||kpointAmount<0||(action!=="send"&&kpointAmount!==0))
    throw new Error("K 點附件必須為非負安全整數，且只能附於一般寄信");
  if(!Number.isSafeInteger(sourceLine)||(couponSource?sourceLine!==0:sourceLine<=0)||
     !Number.isSafeInteger(quantity)||quantity<0||quantity>1000000)
    throw new Error("禮品來源及數量必須為安全整數");
  db.exec("BEGIN IMMEDIATE");
  try{
    const previous=db.prepare([
      "SELECT action,source_line,quantity,recipient_user_id,result_source_line,fee,name,message,kpoint_amount",
      "FROM gift_events WHERE user_id=? AND request_id=?"
    ].join(" ")).get(userId,requestId);
    if(previous){
      if(previous.action!==action||previous.source_line!==sourceLine||
         previous.quantity!==quantity||previous.kpoint_amount!==kpointAmount||
         (previous.recipient_user_id??null)!==(toUserId??null)||
         (previous.message!==message&&!(previous.message===""&&
           action==="send"&&message===DEFAULT_GIFT_MESSAGE)))
        throw new Error("禮品請求編號已用於其他商品、數量、收件人、訊息或 K 點附件");
      db.exec("COMMIT");
      return {action,sourceLine,quantity,name:previous.name,
        recipientUserId:previous.recipient_user_id??null,
        giftSourceLine:previous.result_source_line,fee:previous.fee,replayed:true,...(kpointAmount?{kpointAmount}:{})};
    }
    const result=work();
    // Original mail_do transfers the gift first, then the K points. Web rolls both back on failure.
    if(kpointAmount)transferMailKpointsInTransaction(db,userId,toUserId,kpointAmount);
    db.prepare([
      "INSERT INTO gift_events(user_id,request_id,action,source_line,quantity,",
      "recipient_user_id,result_source_line,fee,name,created_at,message,kpoint_amount)",
      "VALUES(?,?,?,?,?,?,?,?,?,?,?,?)"
    ].join(" ")).run(userId,requestId,action,sourceLine,quantity,toUserId??null,
      result.giftSourceLine,result.fee,result.name,now,message,kpointAmount);
    if(action==="send"){
      const event=db.prepare("SELECT last_insert_rowid() AS id").get().id;
      // 建立寄件及收件資料與道具移轉共用同一個 BEGIN IMMEDIATE。
      recordGiftMail(db,Number(event),
        db.prepare("SELECT user_id,name FROM characters WHERE user_id=?").get(userId),
        db.prepare("SELECT user_id,name FROM characters WHERE user_id=?").get(toUserId),
        result.name,quantity,message,now,kpointAmount);
    }
    db.exec("COMMIT");
    return {action,sourceLine,quantity,...result,recipientUserId:toUserId??null,replayed:false,...(kpointAmount?{kpointAmount}:{})};
  }catch(error){db.exec("ROLLBACK");throw error;}
}
function effectForGift(effect,category){
  let e=effect;
  if(category==="食料品"&&!e.includes("食料品"))e+=",食料品";
  if(category==="ファーストフード"&&!e.includes("ファ"))e+=",ファ";
  return e.replace(/,ギフト/g,"").replace(/ギフト/g,"").replace(/無,/g,"")||"無";
}
// Only the exact Web-created received coupon row may enter the active ledger.
function isReceivedCoupon(row,template){
  if(!row||row.original_id!=="__web_gift__"||row.category!=="ギフト商品"||row.original_name!=="クーポン"||!Array.isArray(template)||template.length!==33||template[1]!=="クーポン")return false;
  let f;try{f=rawFields(row);}catch{return false;}
  return /^[1-9][0-9]*$/.test(f[21])&&Number.isSafeInteger(Number(f[21]))&&f[22]==="回"&&f[30]===String(row.purchased_at)&&f[31]==="0"&&
    typeof f[29]==="string"&&f[29].startsWith(String(template[29]??"").split("\t")[0]+"\t")&&f[29].endsWith("さんからの贈り物です。")&&
    f.every((v,i)=>[0,21,29,30,31].includes(i)||v===template[i]);
}
// basic.cgi::item_do, not recycle.cgi: original purchase wait 60 seconds,
// whole remaining durability * unit price (received coupon = 0), no shop stock.
function physicalCouponSaleQuote(row,template,now){
  if(!isReceivedCoupon(row,template))return null;
  const quantity=rest(row,now);
  if(!Number.isSafeInteger(quantity)||quantity<=0||quantity>row.durability||
     !Number.isSafeInteger(row.purchased_at)||row.purchased_at<=0)return null;
  const last=row.used_at_ms??(row.last_used_at??0)*1000;
  const readyAt=Math.max((row.purchased_at+60)*1000,Math.floor(last/1000)*1000);
  if(!Number.isSafeInteger(last)||last<0||!Number.isSafeInteger(readyAt))return null;
  return {itemId:row.id,sourceLine:row.source_line,quantity,price:0,readyAt,canSell:now>=readyAt};
}
export function listPhysicalCouponSaleOptions(db,userId,now,couponTemplate){
  return db.prepare([
    "SELECT i.*,u.remaining AS used_remaining,u.last_used_at_ms AS used_at_ms FROM legacy_inventory_items i",
    "LEFT JOIN legacy_item_usage u ON u.user_id=i.user_id AND u.source_line=i.source_line",
    "WHERE i.user_id=? AND i.original_id='__web_gift__' AND i.original_name='クーポン' ORDER BY i.source_line"
  ].join(" ")).all(userId).flatMap(row=>{
    const quote=physicalCouponSaleQuote(row,couponTemplate,now);
    return quote?[quote]:[];
  });
}
export function sellReceivedCoupon(db,userId,{sourceLine,itemId,requestId,now,couponTemplate}={}){
  requireArgs(userId,requestId,now);
  if(!Number.isSafeInteger(sourceLine)||sourceLine<1||!Number.isSafeInteger(itemId)||itemId<1)
    throw Error("無效實體券識別");
  db.exec("BEGIN IMMEDIATE");
  try{
    const previous=db.prepare("SELECT item_id,source_line,quantity FROM physical_coupon_sales WHERE user_id=? AND request_id=?").get(userId,requestId);
    if(previous){
      if(previous.item_id!==itemId||previous.source_line!==sourceLine)throw Error("實體券請求編號已用於其他物品");
      db.exec("COMMIT");
      return {itemId,sourceLine,quantity:previous.quantity,price:0,replayed:true};
    }
    if(!db.prepare("SELECT 1 FROM characters WHERE user_id=?").get(userId))throw Error("請先建立角色");
    const row=sourceRow(db,userId,sourceLine);
    const quote=physicalCouponSaleQuote(row,couponTemplate,now);
    if(!quote||row.id!==itemId)throw Error("只能出售本人有效的已收實體優惠券");
    if(!quote.canSell)throw Error("實體優惠券尚未達原版出售時間");
    if(db.prepare("DELETE FROM legacy_inventory_items WHERE user_id=? AND source_line=? AND id=?").run(userId,sourceLine,itemId).changes!==1)
      throw Error("實體券已不存在");
    clearExhaustedCouponRows(db,userId,now);
    db.prepare("INSERT INTO physical_coupon_sales(user_id,request_id,item_id,source_line,quantity,created_at) VALUES(?,?,?,?,?,?)")
      .run(userId,requestId,itemId,sourceLine,quote.quantity,now);
    db.exec("COMMIT");
    return {itemId,sourceLine,quantity:quote.quantity,price:0,replayed:false};
  }catch(error){db.exec("ROLLBACK");throw error;}
}
export function convertToGift(db,userId,{
  sourceLine,quantity=0,requestId,now,hasBuilding,couponTemplate
}={}){
  if(typeof hasBuilding!=="function")throw new Error("缺少禮品店建築驗證");
  return transact(db,userId,requestId,now,"convert",sourceLine,quantity,null,()=>{
    const character=db.prepare("SELECT town_id,money FROM characters WHERE user_id=?").get(userId);
    if(!character)throw new Error("請先建立角色");
    if(!hasBuilding(GIFT_SHOP_SYMBOL,character.town_id))
      throw new Error("角色目前城鎮沒有禮品店");
    if(character.money<GIFT_CONVERSION_FEE)
      throw new Error("禮品轉換手續費 50,000 元，現金不足");
    if(countCategory(db,userId,"ギフト",now)+activeCouponGiftSlots(db,userId)>=GIFT_PURCHASED_LIMIT)
      throw new Error("本人禮品已達 10 格上限");
    const row=sourceRow(db,userId,sourceLine);
    const original=rawFields(row);
    if(["ギフト","ギフト商品"].includes(row.category)&&row.category==="ギフト")
      throw new Error("物品已是未寄送禮品，不可重複轉換");
    if(row.original_name==="クーポン"){
      if(!isReceivedCoupon(row,couponTemplate))throw Error("只能轉換原版來源一致的本人已收優惠券");
      const remaining=rest(row,now),moved=quantity===0?remaining:quantity;
      if(!Number.isSafeInteger(remaining)||remaining<=0||remaining>row.durability||moved<=0||moved>remaining)throw Error("優惠券剩餘耐久或轉換數量不正確");
      const balance=getCouponBalance(db,userId)+moved;
      if(!Number.isSafeInteger(balance))throw Error("優惠券超出安全範圍");
      if(db.prepare("UPDATE characters SET money=money-? WHERE user_id=? AND money>=?").run(GIFT_CONVERSION_FEE,userId,GIFT_CONVERSION_FEE).changes!==1)throw Error("現金不足，禮品轉換未完成");
      db.prepare("INSERT INTO character_coupons(user_id,quantity) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET quantity=excluded.quantity").run(userId,balance);
      if(moved===remaining)db.prepare("DELETE FROM legacy_inventory_items WHERE user_id=? AND source_line=?").run(userId,sourceLine);
      else{original[21]=String(remaining-moved);updateItem(db,row,original);}
      return {giftSourceLine:0,name:row.original_name,moved,fee:GIFT_CONVERSION_FEE};
    }
    const remaining=rest(row,now);
    if(remaining<=0)throw new Error("物品已過期或耐久不足");
    const moved=quantity===0?remaining:quantity;
    if(moved>remaining||moved<=0)throw new Error("轉換數量超過物品目前剩餘耐久");
    const nowSeconds=Math.floor(now/1000);
    const cleanEffect=effectForGift(row.effect,row.category);
    let giftSourceLine;
    if(moved===remaining){
      original[0]="ギフト";original[9]=cleanEffect;
      original[21]=String(moved);
      if(row.durability_unit==="日")original[30]=String(nowSeconds);
      updateItem(db,row,original,row.durability_unit==="日"?nowSeconds:row.purchased_at);
      giftSourceLine=sourceLine;
    }else{
      const left=[...original];left[21]=String(remaining-moved);
      if(row.durability_unit==="日")left[30]=String(nowSeconds);
      updateItem(db,row,left,row.durability_unit==="日"?nowSeconds:row.purchased_at);
      giftSourceLine=nextLine(db,userId);
      const gifted=[...original];
      gifted[0]="ギフト";gifted[9]=cleanEffect;gifted[21]=String(moved);
      if(row.durability_unit==="日")gifted[30]=String(nowSeconds);
      addItem(db,userId,giftSourceLine,"__web_gift__",gifted,now,carryInventorySourcePrice(row,original));
    }
    if(db.prepare("UPDATE characters SET money=money-? WHERE user_id=? AND money>=?")
      .run(GIFT_CONVERSION_FEE,userId,GIFT_CONVERSION_FEE).changes!==1)
      throw new Error("現金不足，禮品轉換未完成");
    return {giftSourceLine,name:row.original_name,moved,fee:GIFT_CONVERSION_FEE};
  });
}
export function sendGift(db,userId,{
  sourceLine,quantity,recipientName,message,requestId,now,giftCoupon=false,couponTemplate,kpointAmount=0
}={}){
  if(typeof giftCoupon!=="boolean"||(giftCoupon&&sourceLine!==undefined&&sourceLine!==null))
    throw Error("無效優惠券來源選擇");
  const mailBody=giftMessage(message);
  if(typeof recipientName!=="string"||!recipientName.trim()||
     recipientName.length>40)
    throw new Error("請提供有效收件人角色名稱");
  const recipient=db.prepare("SELECT user_id,name FROM characters WHERE name=?").get(recipientName);
  if(!recipient)throw new Error("找不到指定的收件角色");
  if(recipient.user_id===userId)throw new Error("不能將禮品寄給自己");
  if(!Number.isSafeInteger(quantity)||quantity<=0)throw new Error("寄送份數必須大於 0");
  // command.pl::gift_souhu_syori sends the selected positive number of coupons,
  // unlike kekkon.cgi::gift_souhu_syori2 which always sends one.
  const source=giftCoupon?0:sourceLine;
  return transact(db,userId,requestId,now,"send",source,quantity,recipient.user_id,()=>
    giftCoupon?{...transferActiveCoupon(db,userId,recipient,couponTemplate,now,quantity),fee:0,recipientName:recipient.name}:
    transferGiftInTransaction(db,userId,recipient,sourceLine,quantity,now),mailBody,giftCoupon,kpointAmount);
}
function transferGiftInTransaction(db,userId,recipient,sourceLine,quantity,now){
    const sender=db.prepare("SELECT name FROM characters WHERE user_id=?").get(userId);
    if(!sender)throw new Error("請先建立角色");
    const row=sourceRow(db,userId,sourceLine);
    const original=rawFields(row);
    if(row.category!=="ギフト")throw new Error("只有已轉換或購入的「ギフト」可以寄送");
    if(row.original_name==="クーポン")
      throw new Error("優惠券必須從本人有效券帳寄送，不接受一般物品來源");
    const remaining=rest(row,now);
    if(quantity>remaining)throw new Error("送出數量超過禮品剩餘耐久");
    if(countCategory(db,recipient.user_id,"ギフト商品",now)>=GIFT_RECEIVED_LIMIT)
      throw new Error("收件人的已收禮品達到 10 格上限");
    const nowSeconds=Math.floor(now/1000);
    const received=[...original];
    received[0]="ギフト商品";
    received[9]=effectForGift(row.effect,row.category);
    received[21]=String(quantity);
    received[30]=String(nowSeconds);
    received[31]="0";
    const oldComment=String(received[29]??"").split("\t")[0];
    received[29]=oldComment+"\t"+sender.name+"さんからの贈り物です。";
    const giftSourceLine=nextLine(db,recipient.user_id);
    if(quantity===remaining){
      db.prepare("DELETE FROM legacy_inventory_items WHERE user_id=? AND source_line=?")
        .run(userId,sourceLine);
    }else{
      const retained=[...original];
      retained[21]=String(remaining-quantity);
      if(row.durability_unit==="日")retained[30]=String(nowSeconds);
      updateItem(db,row,retained,row.durability_unit==="日"?nowSeconds:row.purchased_at);
    }
    addItem(db,recipient.user_id,giftSourceLine,"__web_gift__",received,now,carryInventorySourcePrice(row,original));
    return {giftSourceLine,name:row.original_name,fee:0,recipientName:recipient.name};

}
// Original command.pl::coupon_get loads the single prezento coupon row.
export function parseFamilyCouponTemplate(source){
  const rows=source.split(/\r?\n/).map(line=>line.split("<>")).filter(f=>f[1]==="クーポン");
  if(rows.length!==1||rows[0].length!==34||rows[0][33]!==""||rows[0][0]!=="プレゼント"||rows[0][22]!=="回")throw Error("原版優惠券資料不一致");
  return Object.freeze(rows[0].slice(0,33));
}
// Existing character_coupons is the only active Web coupon authority. A row
// retained at zero by redemption still corresponds to the original active row.
// Zero source/result line in gift_events denotes the ledger, never an inventory ID.
function transferActiveCoupon(db,actor,recipient,template,now,quantity){
  if(!Array.isArray(template)||template.length!==33||template[1]!=="クーポン"||template[22]!=="回")throw Error("缺少原版優惠券資料");
  const balance=getCouponBalance(db,actor);
  if(!Number.isSafeInteger(quantity)||quantity<1||balance<quantity)throw Error("優惠券不足");
  const existing=db.prepare("SELECT 1 FROM character_coupons WHERE user_id=?").get(recipient.user_id);
  let giftSourceLine=0;
  if(existing){
    const next=getCouponBalance(db,recipient.user_id)+quantity;
    if(!Number.isSafeInteger(next))throw Error("優惠券超出安全範圍");
    db.prepare("UPDATE character_coupons SET quantity=? WHERE user_id=?").run(next,recipient.user_id);
  }else{
    if(countCategory(db,recipient.user_id,"ギフト商品",now)>=GIFT_RECEIVED_LIMIT)throw Error("收件人的已收禮品達到 10 格上限");
    const sender=db.prepare("SELECT name FROM characters WHERE user_id=?").get(actor);
    if(!sender)throw Error("請先建立角色");
    const received=[...template];
    received[0]="ギフト商品";received[9]=effectForGift(received[9],"ギフト");received[21]=String(quantity);
    received[29]=String(received[29]??"").split("\t")[0]+"\t"+sender.name+"さんからの贈り物です。";
    received[30]=String(Math.floor(now/1000));received[31]="0";
    giftSourceLine=nextLine(db,recipient.user_id);
    addItem(db,recipient.user_id,giftSourceLine,"__web_gift__",received,now);
  }
  if(balance===quantity)db.prepare("DELETE FROM character_coupons WHERE user_id=?").run(actor);
  else db.prepare("UPDATE character_coupons SET quantity=? WHERE user_id=?").run(balance-quantity,actor);
  return {giftSourceLine,name:"クーポン"};
}
// kekkon.cgi::gift_souhu_syori2 sends the whole selected normal gift, not a
// client-specified quantity. Caller owns the consent transaction/receipt.
export function sendFamilyGiftInTransaction(db,userId,{sourceLine,recipientId,message,kind,inviteId,now,giftCoupon=false,couponTemplate}){
  if(typeof giftCoupon!=="boolean"||(giftCoupon?sourceLine!==null:!Number.isSafeInteger(sourceLine)||sourceLine<1)||!Number.isSafeInteger(inviteId)||inviteId<1||
     !["lover","spouse","lover-accepted","spouse-accepted"].includes(kind))
    throw Error("無效家庭禮品");
  const recipient=db.prepare("SELECT user_id,name FROM characters WHERE user_id=?").get(recipientId);
  if(!recipient||recipientId===userId)throw Error("無效家庭收件人");
  let quantity=1,result;
  if(giftCoupon)result=transferActiveCoupon(db,userId,recipient,couponTemplate,now,1);
  else{
    const row=sourceRow(db,userId,sourceLine);
    rawFields(row);
    quantity=rest(row,now);
    if(!Number.isSafeInteger(quantity)||quantity<=0)throw Error("禮品已過期或耐久不足");
    result=transferGiftInTransaction(db,userId,recipient,sourceLine,quantity,now);
  }
  const event=db.prepare("INSERT INTO gift_events(user_id,request_id,action,source_line,quantity,recipient_user_id,result_source_line,fee,name,created_at,message) VALUES(?,?,'send',?,?,?,?,0,?,?,?)").run(userId,"family:"+kind+":"+inviteId,giftCoupon?0:sourceLine,quantity,recipientId,result.giftSourceLine,result.name,now,message);
  const eventId=Number(event.lastInsertRowid);
  recordGiftMail(db,eventId,db.prepare("SELECT user_id,name FROM characters WHERE user_id=?").get(userId),recipient,result.name,quantity,message,now);
  return eventId;
}
export function listGiftMail(db,userId,limit=GIFT_MAIL_LIMIT){
  if(!Number.isSafeInteger(userId)||userId<1)throw new Error("無效的收件角色帳號");
  const count=Number.isSafeInteger(limit)?Math.max(1,Math.min(limit,GIFT_MAIL_LIMIT)):GIFT_MAIL_LIMIT;
  return db.prepare([
    "SELECT direction,other_name,message,gift_name,quantity,created_at",
    "FROM gift_mail_messages WHERE user_id=? AND event_id IS NOT NULL",
    "ORDER BY created_at DESC,id DESC LIMIT ?"
  ].join(" ")).all(userId,count).map(row=>({
    direction:row.direction,otherName:row.other_name,
    message:row.message,giftName:row.gift_name,
    quantity:row.quantity,createdAt:row.created_at
  }));
}
export function listGiftSources(db,userId,now,couponTemplate){
  const rows=db.prepare([
    "SELECT i.*,u.remaining AS used_remaining FROM legacy_inventory_items i",
    "LEFT JOIN legacy_item_usage u ON u.user_id=i.user_id AND u.source_line=i.source_line",
    "WHERE i.user_id=? ORDER BY i.source_line LIMIT 2100"
  ].join(" ")).all(userId);
  return rows.filter(x=>EDITABLE.has(x.original_id)&&rest(x,now)>0)
    .flatMap(row=>{
      try{rawFields(row);}catch{return [];}
      return [{sourceLine:row.source_line,name:row.original_name,
        category:row.category,quantity:rest(row,now),unit:row.durability_unit,
        canConvert:row.category!=="ギフト"&&(row.original_name!=="クーポン"||isReceivedCoupon(row,couponTemplate)),
        canSend:row.category==="ギフト"&&row.original_name!=="クーポン"}];
    });
}
export function listGiftEvents(db,userId,limit=30){
  return db.prepare([
    "SELECT e.action,e.name,e.source_line,e.quantity,e.fee,e.result_source_line,",
    "e.created_at,c.name AS recipient_name FROM gift_events e",
    "LEFT JOIN characters c ON c.user_id=e.recipient_user_id",
    "WHERE e.user_id=? ORDER BY e.id DESC LIMIT ?"
  ].join(" ")).all(userId,Math.max(1,Math.min(Number.isSafeInteger(limit)?limit:30,50)))
    .map(r=>({action:r.action,name:r.name,sourceLine:r.source_line,
      quantity:r.quantity,fee:r.fee,giftSourceLine:r.result_source_line,
      recipientName:r.recipient_name??null,createdAt:r.created_at}));
}
