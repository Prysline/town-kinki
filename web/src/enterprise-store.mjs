// Enterprise persistence. Called by authenticated adapters; all monetary writes use
// BEGIN IMMEDIATE and actual account/card state. No legacy player import.
import {createHash} from "node:crypto";
import {manufacturingMaterials,quoteManufacturing,manufacturingFields} from "./enterprise-manufacturing.mjs";
import {readTownMap,storeTownMap} from "./town-storage.mjs";
import {RESIDENTIAL_LOTS} from "./housing.mjs";
import {heldInventoryRows,inventoryLife,inventorySlotUsage} from "./inventory-life.mjs";
import {prepareResaleFields,quoteResalePurchase} from "./enterprise-resale-source.mjs";
import {settleActorBankInterestInTransaction,recordBankEntry,refreshBankTaxSnapshot} from "./banking.mjs";
import {requireClassroomCreditCard} from "./legacy-credit.mjs";
import {quoteExtraBuilding,quoteExtraRemodel,emptyEmployee,employeeCap,projectEmployee,trainEmployees,projectEnterpriseIncome} from "./enterprise-source.mjs";
const labels={branch:"分店",operation:"運營公司",corporation:"股份有限公司",resale:"持有物販賣店"};
const safe=n=>{if(!Number.isSafeInteger(n)||n<0)throw Error("企業資產超出安全範圍");return n;};
export function initEnterpriseTables(db){
 db.exec([
 "CREATE TABLE IF NOT EXISTS enterprise_buildings(house_id INTEGER PRIMARY KEY REFERENCES houses(id) ON DELETE CASCADE,owner_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,kind TEXT NOT NULL CHECK(kind IN ('branch','operation','corporation','resale')),UNIQUE(owner_user_id,kind));",
 "CREATE TABLE IF NOT EXISTS enterprise_employees(owner_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,kind TEXT NOT NULL CHECK(kind IN ('operation','corporation')),slot INTEGER NOT NULL CHECK(slot>=0),data_json TEXT NOT NULL,PRIMARY KEY(owner_user_id,kind,slot));",
 "CREATE TABLE IF NOT EXISTS enterprise_officers(owner_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,officer_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,joined_at INTEGER NOT NULL,PRIMARY KEY(owner_user_id,officer_user_id));",
 "CREATE TABLE IF NOT EXISTS enterprise_board_state(owner_user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,public_seq INTEGER NOT NULL DEFAULT 0,member_seq INTEGER NOT NULL DEFAULT 0,last_written_at INTEGER NOT NULL DEFAULT 0,last_read_at INTEGER NOT NULL DEFAULT 0);",
 "CREATE TABLE IF NOT EXISTS enterprise_board_posts(owner_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,board TEXT NOT NULL CHECK(board IN ('public','member')),seq INTEGER NOT NULL,author_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,author_name TEXT NOT NULL,body TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('','join','leave','accepted','dismissed')),created_at INTEGER NOT NULL,PRIMARY KEY(owner_user_id,board,seq));",
 "CREATE TABLE IF NOT EXISTS enterprise_resale_items(id INTEGER PRIMARY KEY AUTOINCREMENT,owner_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,raw_fields_json TEXT NOT NULL,storage INTEGER NOT NULL CHECK(storage IN (0,1)),listed_at INTEGER NOT NULL,last_used_at_ms INTEGER NOT NULL,origin TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('active','transferred')));",
 "CREATE INDEX IF NOT EXISTS enterprise_resale_owner_idx ON enterprise_resale_items(owner_user_id,status,id);",
 "CREATE TABLE IF NOT EXISTS enterprise_manufacturing_days(owner_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,day TEXT NOT NULL,sequence INTEGER NOT NULL,product_name TEXT NOT NULL,result_json TEXT NOT NULL,PRIMARY KEY(owner_user_id,day),UNIQUE(owner_user_id,sequence));",
 "CREATE TABLE IF NOT EXISTS enterprise_access_days(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,last_access_day TEXT NOT NULL);",
 "CREATE TABLE IF NOT EXISTS enterprise_income_days(owner_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,day TEXT NOT NULL,result_json TEXT NOT NULL,PRIMARY KEY(owner_user_id,day));",
 "CREATE TABLE IF NOT EXISTS enterprise_receipts(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,request_id TEXT NOT NULL,args_json TEXT NOT NULL,result_json TEXT NOT NULL,PRIMARY KEY(user_id,request_id));"
 ].join("\n"));
 if(!db.prepare("PRAGMA table_info(enterprise_resale_items)").all().some(c=>c.name==="source_price"))
  db.exec("ALTER TABLE enterprise_resale_items ADD COLUMN source_price INTEGER");
}
function tx(db,fn){db.exec("BEGIN IMMEDIATE");try{const r=fn();db.exec("COMMIT");return r;}catch(e){db.exec("ROLLBACK");throw e;}}
function character(db,id){const c=db.prepare("SELECT * FROM characters WHERE user_id=?").get(id);if(!c)throw Error("請先建立角色");return c;}
function receipt(db,id,requestId,args,fn){
 if(typeof requestId!=="string"||!/^[A-Za-z0-9_-]{8,96}$/.test(requestId))throw Error("無效請求識別碼");
 const signature=JSON.stringify(args),prior=db.prepare("SELECT * FROM enterprise_receipts WHERE user_id=? AND request_id=?").get(id,requestId);
 if(prior){if(prior.args_json!==signature)throw Error("請求識別碼衝突");return {...JSON.parse(prior.result_json),replayed:true};}
 const result=fn();
 db.prepare("INSERT INTO enterprise_receipts VALUES(?,?,?,?)").run(id,requestId,signature,JSON.stringify(result));
 return {...result,replayed:false};
}
function employees(db,id,kind){return db.prepare("SELECT data_json FROM enterprise_employees WHERE owner_user_id=? AND kind=? ORDER BY slot").all(id,kind).map(r=>JSON.parse(r.data_json));}
function writeEmployees(db,id,kind,rows){const q=db.prepare("INSERT INTO enterprise_employees VALUES(?,?,?,?) ON CONFLICT(owner_user_id,kind,slot) DO UPDATE SET data_json=excluded.data_json");rows.forEach((e,i)=>q.run(id,kind,i,JSON.stringify(e)));}
function officers(db,id){return db.prepare("SELECT officer_user_id FROM enterprise_officers WHERE owner_user_id=? ORDER BY joined_at,officer_user_id").all(id).map(r=>r.officer_user_id);}
function ownedKinds(db,id){return db.prepare("SELECT COALESCE(e.kind,'home') kind FROM houses h LEFT JOIN enterprise_buildings e ON h.id=e.house_id WHERE h.owner_user_id=? ORDER BY h.id").all(id).map(r=>r.kind);}
function assets(db,c){const term=db.prepare("SELECT term_balance FROM bank_accounts WHERE user_id=?").get(c.user_id)?.term_balance??0;
 const loan=db.prepare("SELECT daily_payment,remaining_payments FROM bank_loans WHERE user_id=?").get(c.user_id);
 const n=BigInt(c.money)+BigInt(c.bank)+BigInt(term)-BigInt(loan?.daily_payment??0)*BigInt(loan?.remaining_payments??0);
 return safe(Number(n<0n?0n:n));
}
export function extraBuildingKind(db,houseId){
 if(!Number.isSafeInteger(houseId)||houseId<1)return null;
 return db.prepare("SELECT kind FROM enterprise_buildings WHERE house_id=?").get(houseId)?.kind??null;
}
export function extraBuildingQuote(db,rules,catalog,userId,{kind,image}){
 const c=character(db,userId);
 return quoteExtraBuilding(rules,catalog,{townId:c.town_id,image,kind,existingKinds:ownedKinds(db,userId),assets:assets(db,c),stats:JSON.parse(c.stats_json)});
}
export function buildExtraEnterprise(db,rules,catalog,userId,{kind,image,row,column,payment,cardSourceLine=null,requestId,now,today}){
 return tx(db,()=>receipt(db,userId,requestId,["build",kind,image,row,column,payment,cardSourceLine],()=>{
  let c=character(db,userId);
  if(!Number.isInteger(row)||row<0||row>11||!Number.isInteger(column)||column<0||column>15)throw Error("無效位置");
  if(!["cash","credit"].includes(payment))throw Error("無效付款方式");
  settleActorBankInterestInTransaction(db,userId,today,now);c=character(db,userId);
  if(payment==="credit")requireClassroomCreditCard(db,userId,cardSourceLine,now);
  const quote=quoteExtraBuilding(rules,catalog,{townId:c.town_id,image,kind,existingKinds:ownedKinds(db,userId),assets:assets(db,c),stats:JSON.parse(c.stats_json)});
  const map=readTownMap(db,c.town_id),offset=row*16+column,raw=map.tiles[offset];
  if(!RESIDENTIAL_LOTS.includes(raw))throw Error("選定位置不是可建造的空地");
  const field=payment==="cash"?"money":"bank";
  if(c[field]<quote.total)throw Error("建造費不足");
  const id=db.prepare("SELECT MAX(COALESCE((SELECT MAX(id) FROM houses),0),COALESCE((SELECT MAX(house_id) FROM house_events),0))+1 AS id").get().id;
  const name=c.name+"的"+labels[kind];
  db.prepare("INSERT INTO houses(id,owner_user_id,town_id,row_num,column_num,name,image,interior_rank,purchase_price,original_plot,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(id,userId,c.town_id,row,column,name,image,3,quote.total,raw,now);
  db.prepare("INSERT INTO enterprise_buildings VALUES(?,?,?)").run(id,userId,kind);
  if(["operation","corporation"].includes(kind)&&!employees(db,userId,kind).length)writeEmployees(db,userId,kind,[emptyEmployee(rules)]);
  if(kind==="corporation")db.prepare("INSERT OR IGNORE INTO enterprise_officers VALUES(?,?,?)").run(userId,userId,now);
  const tiles=[...map.tiles];tiles[offset]="webhouse_"+id+"="+raw;
  storeTownMap(db,c.town_id,{tiles,originalName:map.originalName,originalRecord:map.fields?map.fields.join("<>")+"\n":""},"web-edited");
  const balance=c[field]-quote.total;
  db.prepare("UPDATE characters SET "+field+"=? WHERE user_id=?").run(balance,userId);
  if(payment==="credit")recordBankEntry(db,userId,"ordinary","企業建造",quote.total,0,balance,now);
  db.prepare("INSERT INTO house_events(user_id,house_id,event_type,town_id,row_num,column_num,house_name,image,amount,created_at) VALUES(?,?,'built',?,?,?,?,?,?,?)").run(userId,id,c.town_id,row,column,name,image,quote.total,now);
  refreshBankTaxSnapshot(db,userId,today);
  return {houseId:id,quote};
 }));
}
// Cash-only additional building remodel; preserve ownership, map, kind and interior.
export function remodelExtraEnterprise(db,rules,catalog,userId,{houseId,image,requestId,now,today}){
 return tx(db,()=>receipt(db,userId,requestId,["remodel",houseId,image],()=>{
  if(!Number.isSafeInteger(houseId)||houseId<1)throw Error("無效房屋編號");
  const h=db.prepare("SELECT h.* FROM houses h JOIN enterprise_buildings e ON e.house_id=h.id AND e.owner_user_id=h.owner_user_id WHERE h.id=? AND h.owner_user_id=?").get(houseId,userId);
  if(!h)throw Error("找不到你擁有的追加建物");
  const quote=quoteExtraRemodel(rules,catalog,{image,currentImage:h.image});
  const map=readTownMap(db,h.town_id);
  if(map.tiles[h.row_num*16+h.column_num]!=="webhouse_"+h.id+"="+h.original_plot)throw Error("街區與建物資料不一致");
  settleActorBankInterestInTransaction(db,userId,today,now);
  const c=character(db,userId);
  if(c.money<quote.total)throw Error("現金不足以支付改裝費");
  if(image!==""){
   db.prepare("UPDATE houses SET image=? WHERE id=? AND owner_user_id=?").run(quote.image,houseId,userId);
   db.prepare("UPDATE characters SET money=? WHERE user_id=?").run(safe(c.money-quote.total),userId);
   db.prepare("INSERT INTO house_remodel_events(user_id,house_id,town_id,row_num,column_num,old_image,new_image,old_interior_rank,new_interior_rank,amount,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(userId,houseId,h.town_id,h.row_num,h.column_num,h.image,quote.image,h.interior_rank,h.interior_rank,quote.total,now);
  }
  refreshBankTaxSnapshot(db,userId,today);
  return {houseId,quote};
 }));
}
function visit(db,userId,houseId){
 const c=character(db,userId);
 const h=db.prepare("SELECT h.*,e.kind FROM houses h JOIN enterprise_buildings e ON e.house_id=h.id WHERE h.id=?").get(houseId);
 if(!h||!["operation","corporation"].includes(h.kind)||h.town_id!==c.town_id)throw Error("找不到本城企業");
 const owner=h.owner_user_id,memberIds=h.kind==="corporation"?officers(db,owner):[owner];
 return {h,owner,memberIds,c};
}
// kaishiya.pl L549–901: public/member board, owner-only approvals and deletion.
const boardActions=new Set(["board-open","board-post","board-approve","board-dismiss","board-delete"]);
function boardState(db,owner){
 return db.prepare("SELECT * FROM enterprise_board_state WHERE owner_user_id=?").get(owner)??{public_seq:0,member_seq:0,last_written_at:0,last_read_at:0};
}
function boardOverview(db,owner,userId,memberIds,rules){
 const state=boardState(db,owner);
 const rows=board=>db.prepare("SELECT seq,author_user_id AS authorId,author_name AS authorName,body,status,created_at AS createdAt FROM enterprise_board_posts WHERE owner_user_id=? AND board=? ORDER BY seq DESC").all(owner,board);
 return {ownerId:owner,public:rows("public"),member:memberIds.includes(userId)?rows("member"):null,
  officers:memberIds.map(id=>({id,name:db.prepare("SELECT name FROM characters WHERE user_id=?").get(id)?.name??""})),
  canJoin:userId!==owner&&!memberIds.includes(userId),canLeave:userId!==owner&&memberIds.includes(userId),officerLimit:rules.officerCap,
  unread:userId===owner&&state.last_written_at>state.last_read_at};
}
function boardBody(value){
 // The original tests 1000 legacy bytes and labels this 500 Japanese characters.
 // UTF-8 Web text counts ASCII as one and other Unicode code points as two legacy units.
 if(typeof value!=="string"||!value.trim()||Array.from(value).reduce((n,ch)=>n+(ch.codePointAt(0)<128?1:2),0)>1000||/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(value))throw Error("留言內容無效或超過原版長度");
 return value;
}
function boardAction(db,rules,userId,visitInfo,{action,board,body,status,seq,targetId,now}){
 const {h,owner,memberIds,c}=visitInfo;
 if(h.kind!=="corporation")throw Error("僅股份有限公司有企業留言板");
 const isOwner=userId===owner,member=memberIds.includes(userId);
 db.prepare("INSERT OR IGNORE INTO enterprise_board_state(owner_user_id) VALUES(?)").run(owner);
 const checkBoard=()=>{if(!["public","member"].includes(board))throw Error("無效留言板");if(board==="member"&&!member)throw Error("沒有會員留言板權限");};
 const requireOwner=()=>{if(!isOwner)throw Error("只有企業屋主可管理役員及留言");};
 const post=(b,content,s)=>{
  const field=b==="public"?"public_seq":"member_seq";
  const number=safe(boardState(db,owner)[field]+1);
  db.prepare("UPDATE enterprise_board_state SET "+field+"=? WHERE owner_user_id=?").run(number,owner);
  db.prepare("INSERT INTO enterprise_board_posts VALUES(?,?,?,?,?,?,?,?)").run(owner,b,number,userId,c.name,content,s,now);
  db.prepare("DELETE FROM enterprise_board_posts WHERE owner_user_id=? AND board=? AND seq NOT IN (SELECT seq FROM enterprise_board_posts WHERE owner_user_id=? AND board=? ORDER BY seq DESC LIMIT 30)").run(owner,b,owner,b);
  if(!isOwner)db.prepare("UPDATE enterprise_board_state SET last_written_at=? WHERE owner_user_id=?").run(now,owner);
  return number;
 };
 let result={};
 if(action==="board-post"){
  checkBoard();
  if(!["","join","leave"].includes(status))throw Error("無效留言申請");
  if(status==="join"&&(board!=="public"||member))throw Error("已是役員或申請位置錯誤");
  if(status==="leave"&&(board!=="member"||isOwner||!member))throw Error("無法申請退會");
  result={seq:post(board,boardBody(body),status)};
 }else if(action==="board-approve"){
  requireOwner();checkBoard();
  if(!Number.isSafeInteger(seq)||seq<1)throw Error("無效留言編號");
  const item=db.prepare("SELECT * FROM enterprise_board_posts WHERE owner_user_id=? AND board=? AND seq=?").get(owner,board,seq);
  if(!item||!["join","leave"].includes(item.status)||item.author_user_id===null||item.author_user_id===owner)throw Error("找不到有效役員申請");
  const applicant=item.author_user_id;character(db,applicant);
  if(item.status==="join"){
   if(board!=="public"||memberIds.includes(applicant))throw Error("已是役員");
   if(memberIds.length>=rules.officerCap)throw Error("役員已達上限");
   db.prepare("INSERT INTO enterprise_officers VALUES(?,?,?)").run(owner,applicant,now);
  }else{
   if(board!=="member"||!memberIds.includes(applicant))throw Error("已非役員");
   db.prepare("DELETE FROM enterprise_officers WHERE owner_user_id=? AND officer_user_id=?").run(owner,applicant);
  }
  db.prepare("UPDATE enterprise_board_posts SET status='accepted' WHERE owner_user_id=? AND board=? AND author_user_id=? AND status=?").run(owner,board,applicant,item.status);
  result={officerId:applicant};
 }else if(action==="board-dismiss"){
  requireOwner();
  if(!Number.isSafeInteger(targetId)||targetId===owner||!memberIds.includes(targetId))throw Error("無效退會指定");
  const name=character(db,targetId).name;
  const message=boardBody(body);
  db.prepare("DELETE FROM enterprise_officers WHERE owner_user_id=? AND officer_user_id=?").run(owner,targetId);
  result={officerId:targetId,seq:post("public","退會者："+name+"\n"+message,"dismissed")};
 }else if(action==="board-delete"){
  requireOwner();checkBoard();
  if(!Number.isSafeInteger(seq)||seq<1)throw Error("無效留言編號");
  if(!db.prepare("DELETE FROM enterprise_board_posts WHERE owner_user_id=? AND board=? AND seq=?").run(owner,board,seq).changes)throw Error("找不到留言");
 }else if(action!=="board-open")throw Error("無效企業留言板操作");
 // Original returns to BBS after each mutation, where owner reads update the marker.
 if(isOwner)db.prepare("UPDATE enterprise_board_state SET last_read_at=? WHERE owner_user_id=?").run(now,owner);
 return result;
}
export function enterpriseOverview(db,rules,jobs,userId,houseId){
 const {h,owner,memberIds}=visit(db,userId,houseId);
 const rows=employees(db,owner,h.kind);
 return {houseId,kind:h.kind,owner:userId===owner,canTrain:memberIds.includes(userId),employeeLimit:employeeCap(rules,h.kind,memberIds.length),employees:rows,officerIds:memberIds,
 board:h.kind==="corporation"?boardOverview(db,owner,userId,memberIds,rules):null,
 income:projectEnterpriseIncome({[h.kind]:rows,ownerId:owner,officerIds:memberIds},jobs)};
}
export function mutateEnterprise(db,rules,jobs,userId,{houseId,action,indices=[],stat=null,amount=null,payment="cash",cardSourceLine=null,board=null,body=null,status="",seq=null,targetId=null,requestId,now,today}){
 const args=boardActions.has(action)?[houseId,action,board,body,status,seq,targetId]:[houseId,action,indices,stat,amount,payment,cardSourceLine];
 return tx(db,()=>receipt(db,userId,requestId,args,()=>{
  const info=visit(db,userId,houseId),{h,owner,memberIds}=info;
  settleActorBankInterestInTransaction(db,userId,today,now);
  if(boardActions.has(action))return boardAction(db,rules,userId,info,{action,board,body,status,seq,targetId,now});
  let rows=employees(db,owner,h.kind),cap=employeeCap(rules,h.kind,memberIds.length);
  // Original visit recalculates and persists jobs for every employee, even for a visitor.
  if(action==="open"){rows=rows.map(e=>projectEmployee(e,jobs));writeEmployees(db,owner,h.kind,rows);return {count:rows.length};}
  if(!memberIds.includes(userId))throw Error("沒有企業教育權限");
  if(action==="hire"){
   if(userId!==owner)throw Error("只有企業屋主可增員");
   if(rows.length>=cap)throw Error("員工已達上限");
   rows=[...rows,emptyEmployee(rules)].map(e=>projectEmployee(e,jobs));
   writeEmployees(db,owner,h.kind,rows);return {count:rows.length};
  }
  if(action==="train-all"&&h.kind==="corporation")indices=rows.map((_,i)=>i);
  else if(action!=="train"||indices.length!==1||!indices.every(i=>i<cap))throw Error("無效企業教育操作或員工已超過現任役員名額");
  if(payment==="credit")requireClassroomCreditCard(db,userId,cardSourceLine,now);
  const c=character(db,userId);
  const result=trainEmployees(rules,jobs,{kind:h.kind,employees:rows,indices,actorStats:JSON.parse(c.stats_json),cash:c.money,bank:c.bank,payment,creditValid:payment==="credit",stat,amount,nowSeconds:Math.floor(now/1000)});
  if(h.kind==="corporation"&&action==="train")result.employees[indices[0]].lastTrainedBy=c.name;
  writeEmployees(db,owner,h.kind,result.employees);
  db.prepare("UPDATE characters SET money=?,bank=?,stats_json=? WHERE user_id=?").run(result.cash,result.bank,JSON.stringify(result.actorStats),userId);
  if(payment==="credit"&&result.cost)recordBankEntry(db,userId,"ordinary","員工教育",result.cost,0,result.bank,now);
  refreshBankTaxSnapshot(db,userId,today);
  return {cost:result.cost,gain:result.gain,consumed:result.consumed};
 }));
}
// Called inside the authoritative daily settlement transaction, AFTER interest/loan/tax.
// Independent per company, no recursive recipient daily settlement. Retained source
// files can still generate income after building sale (baikyku_syoumetu=no).
export function settleEnterpriseIncomeInTransaction(db,jobs,ownerId,today,now){
 const prior=db.prepare("SELECT result_json FROM enterprise_income_days WHERE owner_user_id=? AND day=?").get(ownerId,today);
 if(prior)return {...JSON.parse(prior.result_json),replayed:true};
 character(db,ownerId);
 const operation=employees(db,ownerId,"operation"),corporation=employees(db,ownerId,"corporation");
 if(!operation.length&&!corporation.length)return null;
 const result=projectEnterpriseIncome({operation,corporation,ownerId,officerIds:officers(db,ownerId).filter(id=>db.prepare("SELECT 1 FROM characters WHERE user_id=?").get(id))},jobs);
 const credit=(id,amount,action)=>{
  const c=character(db,id),balance=safe(c.bank+amount);
  db.prepare("UPDATE characters SET bank=? WHERE user_id=?").run(balance,id);
  recordBankEntry(db,id,"ordinary",action,0,amount,balance,now);
  // An officer who has not personally settled today keeps the old tax base.
  // Crediting a company payout is not a town login and must not silently skip Monday tax.
  const account=db.prepare("SELECT last_interest_day FROM bank_accounts WHERE user_id=?").get(id);
  if(id===ownerId||account?.last_interest_day>=today)refreshBankTaxSnapshot(db,id,today);
 };
 if(operation.length)credit(ownerId,result.operating,"運營公司收入");
 if(corporation.length){credit(ownerId,result.corporate,"股份有限公司收入");for(const o of result.officers)credit(o.userId,o.amount,"役員公司收入");}
 db.prepare("INSERT INTO enterprise_income_days VALUES(?,?,?)").run(ownerId,today,JSON.stringify(result));
 return {...result,replayed:false};
}

// Only active player's daily access; no retroactive multiple-day payouts.
// Called after bank interest/loan/tax inside their transaction.
export function settleEnterpriseAccessInTransaction(db,jobs,userId,today,now){
 const previous=db.prepare("SELECT last_access_day FROM enterprise_access_days WHERE user_id=?").get(userId);
 if(!previous){
  db.prepare("INSERT INTO enterprise_access_days VALUES(?,?)").run(userId,today);
  return null;
 }
 if(previous.last_access_day>=today)return null;
 const result=settleEnterpriseIncomeInTransaction(db,jobs,userId,today,now);
 db.prepare("UPDATE enterprise_access_days SET last_access_day=? WHERE user_id=?").run(today,userId);
 return result;
}

// mothimonohanbai.cgi: each listing is a whole individual held item, not wholesale quantity.
// Imported rows and items whose authority is outside the ordinary inventory are isolated.
const resaleOrigins=new Set(["__web_retail__","__web_gift__","__web_recycle__","__web_store__","__web_resale__"]);
function resaleVisit(db,userId,houseId){
 if(!Number.isSafeInteger(houseId)||houseId<1)throw Error("無效販賣店編號");
 const c=character(db,userId);
 const h=db.prepare("SELECT h.* FROM houses h JOIN enterprise_buildings e ON e.house_id=h.id AND e.owner_user_id=h.owner_user_id WHERE h.id=? AND e.kind='resale'").get(houseId);
 if(!h||c.town_id!==h.town_id)throw Error("找不到本城持有物販賣店");
 return {h,c,owner:h.owner_user_id};
}
function resaleSource(row,now,rules,price=0,storage=false){
 if(!row||!resaleOrigins.has(row.original_id)||["ギフト","MB","乗り物","武器","防具","魔法","御守","魚","幻の魚","餌"].includes(row.category)||["健康保険","クーポン"].includes(row.original_name))
  throw Error("此物品來源或特殊狀態尚未接通販賣");
 const f=JSON.parse(row.raw_fields_json);
 if(f[29]?.includes("※移動手段です。"))throw Error("載具來源回執尚未接通販賣");
 if(f[0]!==row.category||f[1]!==row.original_name||f[9]!==row.effect||f[21]!==String(row.durability)||f[22]!==row.durability_unit||Number(f[30])!==row.purchased_at)
  throw Error("物品持有資料與原版欄位不一致");
 const result=prepareResaleFields(rules,f,{remaining:inventoryLife(row,now).remaining,nowSeconds:Math.floor(now/1000),price,storage});
 const last=row.last_used_at_ms??(row.last_used_at??0)*1000;
 safe(last);
 result.fields[26]=String(Math.floor(last/1000));
 // Preserve previously verified price through gift/recycle transitions, not
 // the newly displayed price. Older unknown resale rows remain unknown.
 const sourcePrice=row.resale_source_price!=null?safe(row.resale_source_price):
  row.original_id==="__web_resale__"?null:safe(Number(f[17]));
 return {...result,lastUsedAtMs:last,sourcePrice};
}
export function resaleOverview(db,rules,userId,houseId,now){
 const {owner}=resaleVisit(db,userId,houseId),isOwner=userId===owner;
 const items=db.prepare("SELECT * FROM enterprise_resale_items WHERE owner_user_id=? AND status='active' AND (storage=0 OR ?=1) ORDER BY id DESC").all(owner,isOwner?1:0).map(r=>{
  const f=JSON.parse(r.raw_fields_json);
  return {id:r.id,category:f[0],name:f[1],price:Number(f[17]),durability:Number(f[21]),unit:f[22],storage:Boolean(r.storage),fields:f};
 });
 const sources=isOwner?heldInventoryRows(db,userId,now).flatMap(r=>{
  try{const q=resaleSource(r,now,rules);return [{itemId:r.id,name:r.original_name,category:r.category,remaining:Number(q.fields[21]),unit:q.fields[22],price:q.price,referenceValue:q.referenceValue}];}catch{return [];}
 }):[];
 return {houseId,kind:"resale",owner:isOwner,items,sources,listingLimit:rules.listingLimit};
}
export function mutateResale(db,rules,userId,{houseId,action,itemId=null,listingId=null,price=0,payment="cash",cardSourceLine=null,requestId,now,today}){
 return tx(db,()=>receipt(db,userId,requestId,["resale",houseId,action,itemId,listingId,price,payment,cardSourceLine],()=>{
  const {owner}=resaleVisit(db,userId,houseId),isOwner=userId===owner;
  if(["list","store"].includes(action)){
   if(!isOwner)throw Error("只有販賣店屋主可上架或寄存");
   if(!Number.isSafeInteger(itemId)||itemId<1)throw Error("無效持有物編號");
   if(db.prepare("SELECT COUNT(*) n FROM enterprise_resale_items WHERE owner_user_id=? AND status='active'").get(owner).n>=rules.listingLimit)throw Error("販賣及倉庫已達上限");
   const row=heldInventoryRows(db,userId,now).find(x=>x.id===itemId);
   const q=resaleSource(row,now,rules,price,action==="store");
   const put=db.prepare("INSERT INTO enterprise_resale_items(owner_user_id,raw_fields_json,storage,listed_at,last_used_at_ms,origin,status,source_price) VALUES(?,?,?,?,?,?,'active',?)").run(owner,JSON.stringify(q.fields),q.storage?1:0,now,q.lastUsedAtMs,row.original_id,q.sourcePrice);
   if(db.prepare("DELETE FROM legacy_inventory_items WHERE user_id=? AND id=?").run(userId,itemId).changes!==1)throw Error("物品已不存在");
   return {listingId:Number(put.lastInsertRowid),price:q.price,storage:q.storage};
  }
  if(action!=="buy"||!Number.isSafeInteger(listingId)||listingId<1)throw Error("無效販賣操作");
  const item=db.prepare("SELECT * FROM enterprise_resale_items WHERE owner_user_id=? AND id=? AND status='active'").get(owner,listingId);
  if(!item||(!isOwner&&item.storage))throw Error("找不到可購入的販賣商品");
  const f=JSON.parse(item.raw_fields_json),quote=quoteResalePurchase({price:Number(f[17]),owner:isOwner,storage:Boolean(item.storage),payment});
  const capacity=inventorySlotUsage(db,userId,now);
  if(f[0]==="ギフト商品"){
   if(capacity.receivedGift.used>=rules.receivedGiftLimit)throw Error("已收禮品已達上限");
  }else if(capacity.general.used>=rules.inventoryLimit)throw Error("一般持有物已達上限");
  settleActorBankInterestInTransaction(db,userId,today,now);
  if(!isOwner&&payment==="credit")requireClassroomCreditCard(db,userId,cardSourceLine,now);
  const buyer=character(db,userId),seller=character(db,owner);
  if(buyer.money<quote.cashDebit||buyer.bank<quote.bankDebit)throw Error("付款餘額不足");
  const money=safe(buyer.money-quote.cashDebit),bank=safe(buyer.bank-quote.bankDebit),sellerBank=safe(seller.bank+quote.sellerCredit);
  if(!isOwner){
   db.prepare("UPDATE characters SET money=?,bank=? WHERE user_id=?").run(money,bank,userId);
   db.prepare("UPDATE characters SET bank=? WHERE user_id=?").run(sellerBank,owner);
   if(quote.bankDebit)recordBankEntry(db,userId,"ordinary","持有物販賣店信用付款",quote.bankDebit,0,bank,now);
   if(quote.sellerCredit)recordBankEntry(db,owner,"ordinary","持有物販賣店收入",0,quote.sellerCredit,sellerBank,now);
   const acc=db.prepare("SELECT last_interest_day FROM bank_accounts WHERE user_id=?").get(owner);
   if(acc?.last_interest_day>=today)refreshBankTaxSnapshot(db,owner,today);
  }
  // Original retains item fields, including remaining durability and last usage, and resets purchase time.
  // No merge; the original shop states each item is handled individually.
  f[30]=String(Math.floor(now/1000));
  const seq=db.prepare("SELECT seq FROM sqlite_sequence WHERE name='legacy_inventory_items'").get()?.seq??0;
  const max=db.prepare("SELECT COALESCE(MAX(source_line),0) n FROM legacy_inventory_items WHERE user_id=?").get(userId).n;
  const line=safe(Math.max(max+1,8000000+seq+1));
  const result=db.prepare("INSERT INTO legacy_inventory_items(user_id,original_id,source_line,category,original_name,effect,durability,durability_unit,purchased_at,last_used_at,raw_fields_json,resale_source_price) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)").run(userId,"__web_resale__",line,f[0],f[1],f[9],safe(Number(f[21])),f[22],Number(f[30]),Number(f[26]),JSON.stringify(f),item.source_price);
  if(item.last_used_at_ms>0)db.prepare("INSERT INTO legacy_item_usage(user_id,source_line,remaining,last_used_at_ms) VALUES(?,?,?,?)").run(userId,line,Number(f[21]),item.last_used_at_ms);
  if(db.prepare("UPDATE enterprise_resale_items SET status='transferred' WHERE id=? AND status='active'").run(listingId).changes!==1)throw Error("商品已被領取");
  refreshBankTaxSnapshot(db,userId,today);
  return {listingId,itemId:Number(result.lastInsertRowid),sourceLine:line,...quote};
 }));
}

function manufacturingContext(db,userId,houseId){
 const {h,owner,c}=visit(db,userId,houseId);
 if(h.kind!=="corporation"||owner!==userId)throw Error("只有股份有限公司屋主可製造");
 const shop=db.prepare("SELECT s.* FROM player_shops s JOIN houses h ON h.id=s.house_id LEFT JOIN enterprise_buildings e ON e.house_id=h.id WHERE s.owner_user_id=? AND h.owner_user_id=? AND e.house_id IS NULL").get(owner,owner);
 if(!shop)throw Error("請先設定本人一般住宅的商店種類");
 const prev=db.prepare("SELECT * FROM enterprise_manufacturing_days WHERE owner_user_id=? ORDER BY sequence DESC LIMIT 1").get(owner);
 return {shop,prev,c,materials:manufacturingMaterials(employees(db,owner,"corporation"))};
}
export function manufacturingOverview(db,userId,houseId,today){
 const {shop,prev,c,materials}=manufacturingContext(db,userId,houseId);
 return {houseId,shopHouseId:shop.house_id,category:shop.category,materials,assets:assets(db,c),
  nextSequence:safe((prev?.sequence??0)+1),lastDay:prev?.day??null,canProduce:!prev||prev.day<today,
  defaultName:prev?.product_name??c.name+"の商品"};
}
function productText(value,fallback){
 const s=value===undefined||value===null||value===""?fallback:value;
 if(typeof s!=="string"||Array.from(s).length>100||/[\u0000-\u001F\u007F<>]/u.test(s))throw Error("製造名稱或備註格式不正確");
 return s;
}
export function previewManufacturing(db,userId,houseId,input,today){
 const v=manufacturingOverview(db,userId,houseId,today);
 if(!input||typeof input!=="object"||Array.isArray(input))throw Error("製造資料格式不正確");
 const quote=quoteManufacturing(v.materials,input,v.assets);
 const name=productText(input.name,v.defaultName).replaceAll(" ","");
 if(!name)throw Error("製造品名不可空白");
 const comment=productText(input.comment,"【備考】");
 const result={houseId,shopHouseId:v.shopHouseId,category:v.category,name,comment,sequence:v.nextSequence,quote,canProduce:v.canProduce};
 const signature=createHash("sha256").update(JSON.stringify(result)).digest("hex");
 return {...result,signature};
}
export function produceManufacturing(db,userId,{houseId,input,signature,requestId,now,today}){
 return tx(db,()=>receipt(db,userId,requestId,["manufacture",houseId,input,signature],()=>{
  settleActorBankInterestInTransaction(db,userId,today,now);
  const p=previewManufacturing(db,userId,houseId,input,today);
  if(!p.canProduce)throw Error("本日已完成生產");
  if(p.signature!==signature)throw Error("製造報價已改變，請重新確認");
  const fields=manufacturingFields(p.quote,{category:p.category,name:p.name,comment:p.comment,sequence:p.sequence,now});
  const sku="manufactured-"+userId+"-"+p.sequence;
  db.prepare("INSERT INTO player_manufactured_stock(owner_user_id,house_id,sku,category,name,unit_price,quantity,raw_fields_json,updated_at) VALUES(?,?,?,?,?,?,?,?,?)").run(userId,p.shopHouseId,sku,p.category,fields[1],p.quote.price,p.quote.stock,JSON.stringify(fields),now);
  const result={...p,sku,productName:fields[1]};
  db.prepare("INSERT INTO enterprise_manufacturing_days VALUES(?,?,?,?,?)").run(userId,today,p.sequence,p.name+"（独自製品）",JSON.stringify(result));
  return result;
 }));
}
