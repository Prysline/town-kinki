// SC-02 persistence. Stable user IDs, one relationship authority, typed consent records.
// Shared mailbox, gift, town news and spouse house adapters use the same transactions.
import {AMOUNTS,marriageEligible,coupleExpired,dateOutcome,childAge,childRankingOutcome,independentJob,educationOutcome,feedingOutcome,childRemittance,FAMILY_STATS} from "./social-family-source.mjs";
import {recordBankEntry,refreshBankTaxSnapshot,settleActorBankInterestInTransaction} from "./banking.mjs";
import {requireClassroomCreditCard} from "./legacy-credit.mjs";
import {recordFamilyMailInTransaction,requireFamilyInbox} from "./private-mail.mjs";
import {sendFamilyGiftInTransaction} from "./gift-shop.mjs";
import {heldInventoryRows,inventoryLife} from "./inventory-life.mjs";
import {initTownNewsTables,recordTownNewsInTransaction} from "./town-news.mjs";
const safe=n=>{if(!Number.isSafeInteger(n)||n<0)throw Error("無效家庭數值");return n;};
function id(n){if(!Number.isSafeInteger(n)||n<1)throw Error("無效角色或紀錄");return n;}
export function initFamilyTables(db){
 initTownNewsTables(db);
 db.exec([
 "CREATE TABLE IF NOT EXISTS family_profiles(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,profile_json TEXT NOT NULL,updated_at INTEGER NOT NULL);",
 "CREATE TABLE IF NOT EXISTS family_relations(id INTEGER PRIMARY KEY AUTOINCREMENT,a_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,b_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,kind TEXT NOT NULL CHECK(kind IN ('lover','spouse')),memories_json TEXT NOT NULL,next_date INTEGER NOT NULL,last_actor INTEGER,last_message TEXT NOT NULL DEFAULT '',previous_message TEXT NOT NULL DEFAULT '',CHECK(a_id<b_id),UNIQUE(a_id,b_id));",
 "CREATE TABLE IF NOT EXISTS family_spouses(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,relation_id INTEGER NOT NULL REFERENCES family_relations(id) ON DELETE CASCADE);",
 "CREATE TABLE IF NOT EXISTS family_invites(id INTEGER PRIMARY KEY AUTOINCREMENT,sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,recipient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,kind TEXT NOT NULL CHECK(kind IN ('lover','spouse')),message TEXT NOT NULL,reply TEXT,created_at INTEGER NOT NULL,accepted_at INTEGER,relation_id INTEGER REFERENCES family_relations(id) ON DELETE SET NULL,CHECK(sender_id<>recipient_id));",
 "CREATE TABLE IF NOT EXISTS family_children(id INTEGER PRIMARY KEY AUTOINCREMENT,a_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,b_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,naming_actor INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,data_json TEXT NOT NULL,CHECK(a_id<b_id));",
 "CREATE TABLE IF NOT EXISTS family_receipts(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,request_id TEXT NOT NULL,args_json TEXT NOT NULL,result_json TEXT NOT NULL,PRIMARY KEY(user_id,request_id));",
 "CREATE TABLE IF NOT EXISTS family_access_days(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,last_access_day TEXT NOT NULL);",
 "CREATE TABLE IF NOT EXISTS family_food_exhausted(item_id INTEGER PRIMARY KEY REFERENCES legacy_inventory_items(id) ON DELETE CASCADE,exhausted_at INTEGER NOT NULL);"
 ].join("\n"));
}
function tx(db,fn){db.exec("BEGIN IMMEDIATE");try{const r=fn();db.exec("COMMIT");return r;}catch(e){db.exec("ROLLBACK");throw e;}}
function receipt(db,actor,requestId,args,fn){
 id(actor);if(typeof requestId!=="string"||!/^[A-Za-z0-9_-]{8,80}$/.test(requestId))throw Error("無效請求識別碼");
 const key=JSON.stringify(args),old=db.prepare("SELECT args_json,result_json FROM family_receipts WHERE user_id=? AND request_id=?").get(actor,requestId);
 if(old){if(old.args_json!==key)throw Error("請求識別碼衝突");return {...JSON.parse(old.result_json),replayed:true};}
 const result=fn();
 db.prepare("INSERT INTO family_receipts VALUES(?,?,?,?)").run(actor,requestId,key,JSON.stringify(result));return {...result,replayed:false};
}
function character(db,actor){const c=db.prepare("SELECT * FROM characters WHERE user_id=?").get(id(actor));if(!c)throw Error("請先建立角色");return c;}
function love(db,rules,actor){const c=character(db,actor);if(!rules.enabled||JSON.parse(c.stats_json).love<rules.needLove)throw Error("LOVE不足或系統未啟用");return c;}
// Original couple records order the accepting player first. Older imported/controlled
// rows without accepted consent have no recoverable source order; use stable ID order.
function relationshipNewsIds(db,rel){
 const v=db.prepare("SELECT recipient_id,sender_id FROM family_invites WHERE relation_id=? AND kind='lover' AND accepted_at IS NOT NULL ORDER BY id LIMIT 1").get(rel.id);
 return v?[v.recipient_id,v.sender_id]:[rel.a_id,rel.b_id];
}
function childNewsIds(row){return [row.naming_actor,row.naming_actor===row.a_id?row.b_id:row.a_id];}
function familyNews(db,category,ids,now,extra={}){
 const names=ids.map(actor=>character(db,actor).name),[a,b]=names;
 const pairText=a+"さんと"+b+"さん";
 let message;
 switch(category){
 case "恋人":message=pairText+"が恋人になりました。";break;
 case "結婚":message=pairText+"が結婚しました。";break;
 case "別れ":message=pairText+"が別れました。";break;
 case "男出産":case "女出産":case "出産":{
  const description=category==="男出産"?"元気な男の子":category==="女出産"?"可愛い女の子":"子供";
  message=pairText+"との間に"+description+"が産まれました。「"+extra.child+"」ちゃんと命名したようです。";break;
 }
 case "就職":message=pairText+"の子供「"+extra.child+"」さんが自立して"+extra.job+"になりました。";break;
 default:throw Error("未知家庭新聞");
 }
 recordTownNewsInTransaction(db,{now,category,message,details:{names,...extra}});
}
function pair(a,b){id(a);id(b);if(a===b)throw Error("不能對自己操作");return a<b?[a,b]:[b,a];}
function relation(db,a,b){return db.prepare("SELECT * FROM family_relations WHERE a_id=? AND b_id=?").get(...pair(a,b));}
function count(db,actor){return db.prepare("SELECT COUNT(*) n FROM family_relations WHERE a_id=? OR b_id=?").get(actor,actor).n;}
function profile(db,actor){return db.prepare("SELECT * FROM family_profiles WHERE user_id=?").get(actor);}
function textValue(v,limit){if(typeof v!=="string"||v.length>limit||/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(v))throw Error("無效文字");return v;}
export function parseProfileOptions(ini,kekkon){
 const read=(src,name)=>{const m=src.match(new RegExp("@"+name+"\\s*=\\s*\\(([^\\n]*)\\)\\s*;"));if(!m)throw Error("缺少原版媒合選項 "+name);return [...m[1].matchAll(/'([^']*)'/g)].map(x=>x[1]);};
 return {age:read(ini,"as_age_array"),address:read(ini,"as_address_array"),...Object.fromEntries(Array.from({length:6},(_,i)=>["p"+(i+1),read(i===0?kekkon:ini,"as_prof_array"+(i+1))]))};
}
function validatedProfile(options,input){
 if(!input||typeof input!=="object")throw Error("無效媒合資料");
 return {...Object.fromEntries(Object.entries(options).map(([key,values])=>{const v=input[key]??"";if(!values.includes(v))throw Error("無效原版媒合選項");return [key,v];})),comment:textValue(input.comment??"",1000)};
}
export function writeFamilyProfile(db,rules,options,actor,{action,input=null,requestId,now},jobs=[]){
 return tx(db,()=>receipt(db,actor,requestId,[action,input],()=>{
  safe(now);character(db,actor);
  if(action==="delete"){db.prepare("DELETE FROM family_profiles WHERE user_id=?").run(actor);return {deleted:true};}
  if(action!=="register")throw Error("無效媒合操作");love(db,rules,actor);
  const data=validatedProfile(options,input),c=character(db,actor);
  const term=db.prepare("SELECT term_balance FROM bank_accounts WHERE user_id=?").get(actor)?.term_balance??0;
  const loan=db.prepare("SELECT daily_payment,remaining_payments FROM bank_loans WHERE user_id=?").get(actor);
  const assets=BigInt(c.money)+BigInt(c.bank)+BigInt(term)-BigInt(loan?.daily_payment??0)*BigInt(loan?.remaining_payments??0);
  if(assets>BigInt(Number.MAX_SAFE_INTEGER)||assets<BigInt(Number.MIN_SAFE_INTEGER))throw Error("資產超出安全範圍");
  data.assets=Number(assets);data.job=jobs.find(j=>j.key===c.job_id)?.originalName??"";
  db.prepare("INSERT INTO family_profiles VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET profile_json=excluded.profile_json,updated_at=excluded.updated_at").run(actor,JSON.stringify(data),now);
  return {registered:true};
 }));
}
function checkPair(db,rules,actor,target,kind){
 const a=love(db,rules,actor),b=character(db,target);pair(actor,target);
 if(!profile(db,actor)||!profile(db,target))throw Error("雙方須登錄媒合所");
 if(!rules.sameSex&&a.gender===b.gender)throw Error("原版設定不允許此組合");
 const rel=relation(db,actor,target);
 if(kind==="lover"){
  if(rel)throw Error("已有關係");
  if(count(db,actor)>=rules.maxPartners||count(db,target)>=rules.maxPartners)throw Error("交往人數已達上限");
 }else if(kind==="spouse"){
  if(!rel||rel.kind!=="lover"||!marriageEligible(rules,JSON.parse(rel.memories_json)))throw Error("尚未達求婚條件");
  if(db.prepare("SELECT 1 FROM family_spouses WHERE user_id IN (?,?)").get(actor,target))throw Error("已有配偶");
 }else throw Error("無效關係類別");
 return rel;
}
function familyGiftArgs(base,sourceLine,giftCoupon){
 if(typeof giftCoupon!=="boolean"||(giftCoupon&&sourceLine!==null))throw Error("無效家庭禮品選擇");
 if(giftCoupon)return [...base,{coupon:true}];
 return sourceLine===null?base:[...base,sourceLine];
}
export function familyInvite(db,rules,actor,{target,kind,message,giftSourceLine=null,giftCoupon=false,couponTemplate,requestId,now}){
 return tx(db,()=>receipt(db,actor,requestId,familyGiftArgs([target,kind,message],giftSourceLine,giftCoupon),()=>{
  safe(now);const rel=checkPair(db,rules,actor,target,kind);const body=textValue(message,1000);if(!body.trim())throw Error("請輸入訊息");
  const row=db.prepare("INSERT INTO family_invites(sender_id,recipient_id,kind,message,created_at,relation_id) VALUES(?,?,?,?,?,?)").run(actor,target,kind,body,now,rel?.id??null);
  const inviteId=Number(row.lastInsertRowid);
  const giftEventId=giftSourceLine===null&&!giftCoupon?null:sendFamilyGiftInTransaction(db,actor,{sourceLine:giftSourceLine,recipientId:target,message:body,kind,inviteId,now,giftCoupon,couponTemplate});
  recordFamilyMailInTransaction(db,{senderId:actor,recipientId:target,kind,subjectId:inviteId,message:body,now,giftEventId});
  return {inviteId};
 }));
}
export function acceptFamilyInvite(db,rules,actor,{inviteId,message,giftSourceLine=null,giftCoupon=false,couponTemplate,requestId,now}){
 return tx(db,()=>receipt(db,actor,requestId,familyGiftArgs([inviteId,message],giftSourceLine,giftCoupon),()=>{
  safe(now);const v=db.prepare("SELECT * FROM family_invites WHERE id=? AND recipient_id=?").get(id(inviteId),actor);
  if(!v||v.accepted_at!==null)throw Error("找不到本人可接受的邀請");
  requireFamilyInbox(db,actor,v.kind,v.id);
  const body=textValue(message,1000);if(!body.trim())throw Error("請輸入訊息");
  const rel=checkPair(db,rules,actor,v.sender_id,v.kind);
  if(v.kind==="spouse"&&rel.id!==v.relation_id)throw Error("求婚已失效");
  let relationId;
  if(v.kind==="lover"){
   const row=db.prepare("INSERT INTO family_relations(a_id,b_id,kind,memories_json,next_date) VALUES(?,?,'lover','[0,0,0,0,0]',?)").run(...pair(actor,v.sender_id),Math.floor(now/1000));
   relationId=Number(row.lastInsertRowid);
  }else{
   relationId=rel.id;db.prepare("UPDATE family_relations SET kind='spouse' WHERE id=?").run(relationId);
   const q=db.prepare("INSERT INTO family_spouses VALUES(?,?)");q.run(actor,relationId);q.run(v.sender_id,relationId);
  }
  db.prepare("UPDATE family_invites SET accepted_at=?,reply=?,relation_id=? WHERE id=?").run(now,body,relationId,v.id);
  const kind=v.kind+"-accepted";
  const giftEventId=giftSourceLine===null&&!giftCoupon?null:sendFamilyGiftInTransaction(db,actor,{sourceLine:giftSourceLine,recipientId:v.sender_id,message:body,kind,inviteId:v.id,now,giftCoupon,couponTemplate});
  recordFamilyMailInTransaction(db,{senderId:actor,recipientId:v.sender_id,kind,subjectId:v.id,message:body,now,giftEventId});
  familyNews(db,v.kind==="lover"?"恋人":"結婚",[actor,v.sender_id],now);
  return {relationId,kind:v.kind};
 }));
}
function ownRelation(db,actor,relId){
 const row=db.prepare("SELECT * FROM family_relations WHERE id=? AND (a_id=? OR b_id=?)").get(id(relId),actor,actor);
 if(!row)throw Error("找不到本人關係");return row;
}
export function familyDate(db,rules,actor,{relationId,name,payment,cardSourceLine=null,requestId,now,today},rng=Math.random){
 return tx(db,()=>receipt(db,actor,requestId,[relationId,name,payment,cardSourceLine],()=>{
  const rel=ownRelation(db,actor,relationId);
  if(!["cash","credit"].includes(payment))throw Error("無效付款");
  settleActorBankInterestInTransaction(db,actor,today,now);
  if(payment==="credit")requireClassroomCreditCard(db,actor,cardSourceLine,now);
  const c=character(db,actor),field=payment==="credit"?"bank":"money";
  const out=dateOutcome(rules,{kind:rel.kind,values:JSON.parse(rel.memories_json),nextDate:rel.next_date,lastActor:rel.last_actor,actor,now:Math.floor(now/1000),name,balance:c[field]},rng);
  db.prepare("UPDATE characters SET "+field+"=? WHERE user_id=?").run(out.balance,actor);
  if(payment==="credit"&&out.cost)recordBankEntry(db,actor,"ordinary","約會費用",out.cost,0,out.balance,now);
  refreshBankTaxSnapshot(db,actor,today);
  db.prepare("UPDATE family_relations SET memories_json=?,next_date=?,last_actor=?,previous_message=last_message,last_message=? WHERE id=?").run(JSON.stringify(out.memories),out.nextDate,actor,out.message,rel.id);
  let childId=null;
  if(out.child){
   const row=db.prepare("INSERT INTO family_children(a_id,b_id,naming_actor,data_json) VALUES(?,?,?,?)").run(rel.a_id,rel.b_id,actor,JSON.stringify(out.child));
   childId=Number(row.lastInsertRowid);
   const other=rel.a_id===actor?rel.b_id:rel.a_id;
   recordFamilyMailInTransaction(db,{senderId:other,recipientId:actor,kind:"naming",subjectId:childId,message:"請決定子女的名字。",now,inboxOnly:true});
  }
  return {...out,childId};
 }));
}
export function breakFamilyRelation(db,actor,{relationId,requestId,now}){
 return tx(db,()=>receipt(db,actor,requestId,[relationId],()=>{
  const rel=ownRelation(db,actor,relationId);
  familyNews(db,"別れ",relationshipNewsIds(db,rel),now);
  db.prepare("DELETE FROM family_children WHERE a_id=? AND b_id=?").run(rel.a_id,rel.b_id);
  db.prepare("DELETE FROM family_relations WHERE id=?").run(rel.id);
  return {removed:true};
 }));
}
// Only the original couple ranking entry may call this sweep, not a read overview.
function sweepFamilyRelations(db,rules,now){
 const removed=[];for(const rel of db.prepare("SELECT * FROM family_relations ORDER BY id DESC").all()){
  if(coupleExpired(rules,rel.kind,rel.next_date,Math.floor(now/1000))){
   // The direct expiry news call is commented out, but spouse-ID cleanup still writes it.
   const ids=relationshipNewsIds(db,rel);
   if(rel.kind==="spouse"&&db.prepare("SELECT 1 FROM family_spouses WHERE user_id=? AND relation_id=?").get(ids[0],rel.id))familyNews(db,"別れ",ids,now);
   db.prepare("DELETE FROM family_relations WHERE id=?").run(rel.id);removed.push(rel.id);
  }
 }return {removed};
}
export function rankFamilyRelations(db,rules,now){return tx(db,()=>sweepFamilyRelations(db,rules,now));}
function ownChild(db,actor,childId){
 const row=db.prepare("SELECT * FROM family_children WHERE id=? AND (a_id=? OR b_id=?)").get(id(childId),actor,actor);
 if(!row)throw Error("找不到本人子女");return row;
}
function saveChild(db,row,data){db.prepare("UPDATE family_children SET data_json=? WHERE id=?").run(JSON.stringify(data),row.id);}
export function nameFamilyChild(db,actor,{childId,name,decline=false,requestId,now,randomSex=true}){
 return tx(db,()=>receipt(db,actor,requestId,[childId,name,decline],()=>{
  const row=ownChild(db,actor,childId),child=JSON.parse(row.data_json);
  if(row.naming_actor!==actor||child.name||child.independent)throw Error("沒有命名權限或已命名");
  requireFamilyInbox(db,actor,"naming",childId);
  if(decline===true){db.prepare("DELETE FROM family_children WHERE id=?").run(row.id);return {removed:true};}
  const value=textValue(name,20).trim();
  if(!value||Array.from(value).reduce((n,ch)=>n+(ch.codePointAt(0)<128?1:2),0)>20)throw Error("無效子女名稱");
  saveChild(db,row,{...child,name:value,bornAt:Math.floor(now/1000)});
  const category=randomSex&&child.sex==="m"?"男出産":randomSex&&child.sex==="f"?"女出産":"出産";
  familyNews(db,category,childNewsIds(row),now,{child:value});
  return {childId,name:value};
 }));
}
function sweepFamilyChildren(db,rules,jobs,now){
 const removed=[],independent=[];for(const row of db.prepare("SELECT * FROM family_children ORDER BY id DESC").all()){
  const child=JSON.parse(row.data_json),out=childRankingOutcome(rules,child,Math.floor(now/1000));
  if(out.startsWith("remove-")){db.prepare("DELETE FROM family_children WHERE id=?").run(row.id);removed.push({id:row.id,reason:out});}
  else if(out==="independence"){const job=independentJob(rules,child,jobs);saveChild(db,row,{...child,independent:true,job});familyNews(db,"就職",childNewsIds(row),now,{child:child.name,job});independent.push({id:row.id,job});}
 }return {removed,independent};
}
export function rankFamilyChildren(db,rules,jobs,now){return tx(db,()=>sweepFamilyChildren(db,rules,jobs,now));}
// Ranking is an original mutation entry: sweep and returned snapshot share one receipt.
export function rankFamilyWithReceipt(db,rules,jobs,actor,{kind,requestId,now}){
 requireEnabled(db,rules,actor);
 return tx(db,()=>receipt(db,actor,requestId,["rank",kind],()=>{
  if(kind==="couples")sweepFamilyRelations(db,rules,now);
  else if(kind==="children")sweepFamilyChildren(db,rules,jobs,now);
  else throw Error("無效排行");
  return familyRanking(db,rules,kind,now);
 }));
}
// Called in the same transaction as actor banking and before enterprise income.
// First access establishes baseline, no catch-up multiplier, no passive payee settlement.
export function settleFamilyAccessInTransaction(db,jobs,actor,today,now){
 if(typeof today!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(today))throw Error("無效結算日");
 const previous=db.prepare("SELECT last_access_day FROM family_access_days WHERE user_id=?").get(actor);
 if(!previous){db.prepare("INSERT INTO family_access_days VALUES(?,?)").run(actor,today);return {total:0,baseline:true};}
 if(previous.last_access_day>=today)return {total:0,replayed:true};
 let bank=character(db,actor).bank,total=0;
 const salaries=new Map(jobs.map(j=>[j.originalName,j.salary]));
 for(const row of db.prepare("SELECT * FROM family_children WHERE a_id=? OR b_id=? ORDER BY id DESC").all(actor,actor)){
  const child={...JSON.parse(row.data_json),parents:[row.a_id,row.b_id]};
  if(!child.independent)continue;
  const amount=childRemittance(child,actor,salaries.get(child.job)??0,Math.floor(now/1000));
  bank=safe(bank+amount);total=safe(total+amount);
  recordBankEntry(db,actor,"ordinary","子女匯款←"+child.name,0,amount,bank,now);
 }
 db.prepare("UPDATE characters SET bank=? WHERE user_id=?").run(bank,actor);
 db.prepare("UPDATE family_access_days SET last_access_day=? WHERE user_id=?").run(today,actor);
 refreshBankTaxSnapshot(db,actor,today);
 return {total};
}

function careChild(db,rules,actor,childId,now){
 const row=ownChild(db,actor,childId),child=JSON.parse(row.data_json),seconds=Math.floor(now/1000);
 if(!child.name||child.independent)throw Error("子女不在可育兒階段");
 if(seconds-child.lastCareAt<rules.careHours*3600)throw Error("尚未達育兒間隔");
 if(child.lastCareActor===actor)throw Error("下次須由另一親方育兒");
 return {row,child,seconds};
}
export function educateFamilyChild(db,rules,actor,{childId,key,amount,payment,cardSourceLine=null,requestId,now,today}){
 return tx(db,()=>receipt(db,actor,requestId,[childId,key,amount,payment,cardSourceLine],()=>{
  const {row,child,seconds}=careChild(db,rules,actor,childId,now);
  if(!["cash","credit"].includes(payment))throw Error("無效付款");
  settleActorBankInterestInTransaction(db,actor,today,now);
  if(payment==="credit")requireClassroomCreditCard(db,actor,cardSourceLine,now);
  const c=character(db,actor),field=payment==="credit"?"bank":"money";
  const out=educationOutcome(rules,{parentStats:JSON.parse(c.stats_json),childStats:child.stats,key,amount,balance:c[field],height:child.height,weight:child.weight});
  db.prepare("UPDATE characters SET "+field+"=?,stats_json=? WHERE user_id=?").run(out.balance,JSON.stringify(out.parentStats),actor);
  if(payment==="credit"&&out.cost)recordBankEntry(db,actor,"ordinary","育兒教育費",out.cost,0,out.balance,now);
  refreshBankTaxSnapshot(db,actor,today);
  saveChild(db,row,{...child,stats:out.childStats,total:out.total,lastCareAt:seconds,lastCareActor:actor,lastCareMessage:{kind:"education",key,gain:out.gain,at:seconds}});
  return {childId,gain:out.gain,cost:out.cost,total:out.total};
 }));
}

// kekkon.cgi::kosodate: one selection by original name, all matching held rows,
// one RNG draw per row. Do not apply the parent's ordinary meal/use cooldown.
function foodData(row,now){
 if(!["食料品","ファーストフード"].includes(row.category)||row.original_id==="__web_osaka_quarantine__")throw Error("未核實的餵食分類");
 const raw=JSON.parse(row.raw_fields_json);
 if(!Array.isArray(raw)||raw.length!==33||raw.some(x=>typeof x!=="string")||
    raw[0]!==row.category||raw[1]!==row.original_name||raw[9]!==row.effect||
    raw[21]!==String(row.durability)||raw[22]!==row.durability_unit||
    !["回","日"].includes(row.durability_unit))throw Error("餵食來源欄位不一致");
 const remaining=inventoryLife(row,now).remaining;
 if(!Number.isSafeInteger(remaining)||remaining<=0||
    (row.durability_unit==="日"&&(!Number.isSafeInteger(row.purchased_at)||row.purchased_at<=0||row.purchased_at*1000>now||raw[30]!==String(row.purchased_at))))
   throw Error("食物已耗盡或未生效");
 const number=value=>{if(!/^-?\d+(?:\.\d+)?$/.test(value)&&value!=="")throw Error("無效食物數值");const n=Number(value);if(!Number.isFinite(n))throw Error("無效食物數值");return n;};
 const lastUsed=row.last_used_at_ms??((row.last_used_at??0)*1000);
 safe(lastUsed);
 return {row,remaining,unit:row.durability_unit,calories:number(raw[25]),physical:raw.slice(11,17).map(number),lastUsed};
}
function foodGroups(db,actor,now){
 const groups=new Map();
 for(const row of heldInventoryRows(db,actor,now)){
  if(inventoryLife(row,now).remaining<=0)continue;
  const group=groups.get(row.original_name)??[];group.push(row);groups.set(row.original_name,group);
 }
 return groups;
}
function feedingChoices(db,actor,now){
 return [...foodGroups(db,actor,now)].flatMap(([name,rows])=>{
  try{rows.forEach(row=>foodData(row,now));return [{name,rows:rows.length}];}catch{return [];}
 });
}
export function feedFamilyChild(db,rules,actor,{childId,name,requestId,now},rng=Math.random){
 return tx(db,()=>receipt(db,actor,requestId,["feed",childId,name],()=>{
  safe(now);const {row,child,seconds}=careChild(db,rules,actor,childId,now);
  const parentStats=JSON.parse(character(db,actor).stats_json);
  FAMILY_STATS.forEach(key=>safe(parentStats[key]));
  if(typeof name!=="string"||!name)throw Error("無效食物名稱");
  const matches=foodGroups(db,actor,now).get(name);
  if(!matches?.length)throw Error("沒有本人可餵食的食物");
  // Mixed-category same-name or malformed archived rows are isolated as a group;
  // no partial consumption or guessing the non-food effect.
  const foods=matches.map(item=>foodData(item,now));
  // Original write path reads uninitialized now_time, unlike display path.
  // Use the actual server epoch for the documented age bands, not an altered multiplier.
  const age=childAge(child.bornAt,seconds);
  let next={height:child.height,weight:child.weight,total:child.total};
  const consumed=[];
  for(const food of foods){
   const out=feedingOutcome({age,height:next.height,weight:next.weight,stats:child.stats,calories:food.calories,physical:food.physical,unit:food.unit},rng);
   if(out.height<0||out.weight<0)throw Error("無效子女體格");
   next=out;
   if(food.unit==="回"){
    const remaining=food.remaining-1;
    db.prepare("INSERT INTO legacy_item_usage(user_id,source_line,remaining,last_used_at_ms) VALUES(?,?,?,?) ON CONFLICT(user_id,source_line) DO UPDATE SET remaining=excluded.remaining").run(actor,food.row.source_line,remaining,food.lastUsed);
    // Retain archived source and source-line allocator/history; the original removes
    // a depleted feeding item immediately, not after its ordinary use cooldown.
    if(!remaining)db.prepare("INSERT INTO family_food_exhausted(item_id,exhausted_at) VALUES(?,?)").run(food.row.id,now);
    consumed.push({sourceLine:food.row.source_line,remaining});
   }
  }
  saveChild(db,row,{...child,height:next.height,weight:next.weight,total:next.total,lastFedAt:seconds,lastCareAt:seconds,lastCareActor:actor,lastCareMessage:{kind:"feeding",name,at:seconds}});
  return {childId,name,rows:foods.length,consumed,height:next.height,weight:next.weight,total:next.total};
 }));
}
function requireEnabled(db,rules,actor){character(db,actor);if(!rules.enabled)throw Error("戀愛系統未啟用");}
export function familyOverview(db,rules,options,actor,now,{name="",page=0,filters={}}={}){
 requireEnabled(db,rules,actor);
 const c=character(db,actor),mine=profile(db,actor),seconds=Math.floor(now/1000);
 safe(page);if(!rules.pageSize||page%rules.pageSize!==0)throw Error("無效媒合頁碼");
 if(typeof name!=="string"||name.length>40)throw Error("無效角色名稱");
 for(const [key,value] of Object.entries(filters))if(!options[key]?.includes(value))throw Error("無效媒合條件");
 const rows=db.prepare("SELECT p.*,c.name,c.gender FROM family_profiles p JOIN characters c ON c.user_id=p.user_id ORDER BY p.updated_at DESC,p.user_id DESC").all();
 const view=r=>({userId:r.user_id,name:r.name,gender:r.gender,...JSON.parse(r.profile_json)});
 const candidates=rows.filter(r=>r.user_id!==actor&&(rules.sameSex||c.gender!==r.gender)&&(!name||r.name===name)).map(view)
  .filter(p=>Object.entries(filters).every(([key,value])=>!value||p[key]===value));
 const relations=db.prepare("SELECT r.*,a.name a_name,b.name b_name FROM family_relations r JOIN characters a ON a.user_id=r.a_id JOIN characters b ON b.user_id=r.b_id WHERE r.a_id=? OR r.b_id=? ORDER BY r.id DESC").all(actor,actor).map(r=>{
  const other=r.a_id===actor?r.b_id:r.a_id,values=JSON.parse(r.memories_json);
  return {id:r.id,partnerId:other,partnerName:r.a_id===actor?r.b_name:r.a_name,kind:r.kind,memories:values,total:values.reduce((a,b)=>a+b,0),nextDate:r.next_date,lastMessage:r.last_message,previousMessage:r.previous_message,canDate:r.next_date<=seconds&&r.last_actor!==actor,
   canPropose:r.kind==="lover"&&Boolean(mine)&&Boolean(profile(db,other))&&JSON.parse(c.stats_json).love>=rules.needLove&&marriageEligible(rules,values)&&!db.prepare("SELECT 1 FROM family_spouses WHERE user_id IN (?,?)").get(actor,other)};
 });
 const children=db.prepare("SELECT f.*,a.name a_name,b.name b_name FROM family_children f JOIN characters a ON a.user_id=f.a_id JOIN characters b ON b.user_id=f.b_id WHERE f.a_id=? OR f.b_id=? ORDER BY f.id DESC").all(actor,actor).map(row=>{
  const child=JSON.parse(row.data_json);
  return {...child,id:row.id,otherParent:row.a_id===actor?row.b_name:row.a_name,age:childAge(child.bornAt,seconds),canName:!child.name&&row.naming_actor===actor,
   canCare:Boolean(child.name)&&!child.independent&&seconds-child.lastCareAt>=rules.careHours*3600&&child.lastCareActor!==actor};
 });
 return {ownProfile:mine?view(rows.find(r=>r.user_id===actor)):null,canRegister:JSON.parse(c.stats_json).love>=rules.needLove,options,profiles:candidates.slice(page,page+rules.pageSize),page,totalProfiles:candidates.length,pageSize:rules.pageSize,relations,children,dates:rules.dates,needLove:rules.needLove,maxPartners:rules.maxPartners,marriageTotal:rules.marriageTotal,marriageEach:rules.marriageEach,educationFee:rules.educationFee,educationAmounts:AMOUNTS,careHours:rules.careHours,feedingFoods:feedingChoices(db,actor,now)};
}
export function familyRanking(db,rules,kind,now){
 const seconds=Math.floor(now/1000);
 if(kind==="couples"){
  const rows=db.prepare("SELECT r.*,a.name a_name,b.name b_name FROM family_relations r JOIN characters a ON a.user_id=r.a_id JOIN characters b ON b.user_id=r.b_id ORDER BY r.id DESC").all().map(r=>{
   const memories=JSON.parse(r.memories_json);
   const label=r.kind==="spouse"?"spouse":db.prepare("SELECT 1 FROM family_spouses WHERE user_id IN (?,?)").get(r.a_id,r.b_id)?"affair":"lover";
   return {names:[r.a_name,r.b_name],kind:label,memories,total:memories.reduce((a,b)=>a+b,0)};
  });
  return {couples:[...rows].sort((a,b)=>b.total-a.total),topMemories:Array.from({length:5},(_,i)=>[...rows].sort((a,b)=>b.memories[i]-a.memories[i]).slice(0,3))};
 }
 if(kind!=="children")throw Error("無效排行");
 const groups={preschool:[],primary:[],middle:[],high:[],adult:[],senior:[]};
 const rows=db.prepare("SELECT f.*,a.name a_name,b.name b_name FROM family_children f JOIN characters a ON a.user_id=f.a_id JOIN characters b ON b.user_id=f.b_id ORDER BY f.id DESC").all().map(r=>({...JSON.parse(r.data_json),parents:[r.a_name,r.b_name]})).filter(c=>c.name).sort((a,b)=>b.bornAt-a.bornAt);
 for(const c of rows){
  const age=childAge(c.bornAt,seconds),group=age>Math.trunc((rules.maxAge-18)/2)+19?"senior":age>18?"adult":age>=16?"high":age>=13?"middle":age>=7?"primary":"preschool";
  // Original loops stop AFTER incrementing rank to 20, so minor groups show 19.
  if(!["adult","senior"].includes(group)&&groups[group].length>=19)continue;
  groups[group].push({name:c.name,parents:c.parents,age,height:c.height,weight:c.weight,total:c.total,job:c.job??"",sex:c.sex});
 }
 return {groups};
}
export function updateFamilyContact(db,actor,{childId,first="",second="",requestId}){
 return tx(db,()=>receipt(db,actor,requestId,["contact",childId,first,second],()=>{
  const row=ownChild(db,actor,childId),child=JSON.parse(row.data_json);
  if(!child.name||child.independent)throw Error("子女不在可育兒階段");
  const a=textValue(first,1000),b=textValue(second,25);
  saveChild(db,row,{...child,contact1:a||child.contact1||"",contact2:b||child.contact2||""});
  return {childId};
 }));
}
