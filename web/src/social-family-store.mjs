// SC-02 isolated persistence candidate. Not registered as a public route.
// Stable user IDs, one relationship authority, typed consent records.
// Mail/gift/news/house ACL adapters are still required before production exposure.
import {marriageEligible,coupleExpired,dateOutcome,childRankingOutcome,independentJob,educationOutcome,childRemittance} from "./social-family-source.mjs";
import {recordBankEntry,refreshBankTaxSnapshot,settleActorBankInterestInTransaction} from "./banking.mjs";
import {requireClassroomCreditCard} from "./legacy-credit.mjs";
import {recordFamilyMailInTransaction,requireFamilyInbox} from "./private-mail.mjs";
import {sendFamilyGiftInTransaction} from "./gift-shop.mjs";
const safe=n=>{if(!Number.isSafeInteger(n)||n<0)throw Error("無效家庭數值");return n;};
function id(n){if(!Number.isSafeInteger(n)||n<1)throw Error("無效角色或紀錄");return n;}
export function initFamilyTables(db){
 db.exec([
 "CREATE TABLE IF NOT EXISTS family_profiles(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,profile_json TEXT NOT NULL,updated_at INTEGER NOT NULL);",
 "CREATE TABLE IF NOT EXISTS family_relations(id INTEGER PRIMARY KEY AUTOINCREMENT,a_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,b_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,kind TEXT NOT NULL CHECK(kind IN ('lover','spouse')),memories_json TEXT NOT NULL,next_date INTEGER NOT NULL,last_actor INTEGER,last_message TEXT NOT NULL DEFAULT '',previous_message TEXT NOT NULL DEFAULT '',CHECK(a_id<b_id),UNIQUE(a_id,b_id));",
 "CREATE TABLE IF NOT EXISTS family_spouses(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,relation_id INTEGER NOT NULL REFERENCES family_relations(id) ON DELETE CASCADE);",
 "CREATE TABLE IF NOT EXISTS family_invites(id INTEGER PRIMARY KEY AUTOINCREMENT,sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,recipient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,kind TEXT NOT NULL CHECK(kind IN ('lover','spouse')),message TEXT NOT NULL,reply TEXT,created_at INTEGER NOT NULL,accepted_at INTEGER,relation_id INTEGER REFERENCES family_relations(id) ON DELETE SET NULL,CHECK(sender_id<>recipient_id));",
 "CREATE TABLE IF NOT EXISTS family_children(id INTEGER PRIMARY KEY AUTOINCREMENT,a_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,b_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,naming_actor INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,data_json TEXT NOT NULL,CHECK(a_id<b_id));",
 "CREATE TABLE IF NOT EXISTS family_receipts(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,request_id TEXT NOT NULL,args_json TEXT NOT NULL,result_json TEXT NOT NULL,PRIMARY KEY(user_id,request_id));",
 "CREATE TABLE IF NOT EXISTS family_access_days(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,last_access_day TEXT NOT NULL);"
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
export function writeFamilyProfile(db,rules,options,actor,{action,input=null,requestId,now}){
 return tx(db,()=>receipt(db,actor,requestId,[action,input],()=>{
  safe(now);character(db,actor);
  if(action==="delete"){db.prepare("DELETE FROM family_profiles WHERE user_id=?").run(actor);return {deleted:true};}
  if(action!=="register")throw Error("無效媒合操作");love(db,rules,actor);
  const data=validatedProfile(options,input);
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
export function familyInvite(db,rules,actor,{target,kind,message,giftSourceLine=null,requestId,now}){
 return tx(db,()=>receipt(db,actor,requestId,giftSourceLine===null?[target,kind,message]:[target,kind,message,giftSourceLine],()=>{
  safe(now);const rel=checkPair(db,rules,actor,target,kind);const body=textValue(message,1000);if(!body.trim())throw Error("請輸入訊息");
  const row=db.prepare("INSERT INTO family_invites(sender_id,recipient_id,kind,message,created_at,relation_id) VALUES(?,?,?,?,?,?)").run(actor,target,kind,body,now,rel?.id??null);
  const inviteId=Number(row.lastInsertRowid);
  const giftEventId=giftSourceLine===null?null:sendFamilyGiftInTransaction(db,actor,{sourceLine:giftSourceLine,recipientId:target,message:body,kind,inviteId,now});
  recordFamilyMailInTransaction(db,{senderId:actor,recipientId:target,kind,subjectId:inviteId,message:body,now,giftEventId});
  return {inviteId};
 }));
}
export function acceptFamilyInvite(db,rules,actor,{inviteId,message,giftSourceLine=null,requestId,now}){
 return tx(db,()=>receipt(db,actor,requestId,giftSourceLine===null?[inviteId,message]:[inviteId,message,giftSourceLine],()=>{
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
  const giftEventId=giftSourceLine===null?null:sendFamilyGiftInTransaction(db,actor,{sourceLine:giftSourceLine,recipientId:v.sender_id,message:body,kind,inviteId:v.id,now});
  recordFamilyMailInTransaction(db,{senderId:actor,recipientId:v.sender_id,kind,subjectId:v.id,message:body,now,giftEventId});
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
export function breakFamilyRelation(db,actor,{relationId,requestId}){
 return tx(db,()=>receipt(db,actor,requestId,[relationId],()=>{
  const rel=ownRelation(db,actor,relationId);
  db.prepare("DELETE FROM family_children WHERE a_id=? AND b_id=?").run(rel.a_id,rel.b_id);
  db.prepare("DELETE FROM family_relations WHERE id=?").run(rel.id);
  return {removed:true};
 }));
}
// Only the original couple ranking entry may call this sweep, not a read overview.
export function rankFamilyRelations(db,rules,now){
 return tx(db,()=>{const removed=[];for(const rel of db.prepare("SELECT * FROM family_relations ORDER BY id").all()){
  if(coupleExpired(rules,rel.kind,rel.next_date,Math.floor(now/1000))){
   db.prepare("DELETE FROM family_relations WHERE id=?").run(rel.id);removed.push(rel.id);
  }
 }return {removed};});
}
function ownChild(db,actor,childId){
 const row=db.prepare("SELECT * FROM family_children WHERE id=? AND (a_id=? OR b_id=?)").get(id(childId),actor,actor);
 if(!row)throw Error("找不到本人子女");return row;
}
function saveChild(db,row,data){db.prepare("UPDATE family_children SET data_json=? WHERE id=?").run(JSON.stringify(data),row.id);}
export function nameFamilyChild(db,actor,{childId,name,decline=false,requestId,now}){
 return tx(db,()=>receipt(db,actor,requestId,[childId,name,decline],()=>{
  const row=ownChild(db,actor,childId),child=JSON.parse(row.data_json);
  if(row.naming_actor!==actor||child.name||child.independent)throw Error("沒有命名權限或已命名");
  requireFamilyInbox(db,actor,"naming",childId);
  if(decline===true){db.prepare("DELETE FROM family_children WHERE id=?").run(row.id);return {removed:true};}
  const value=textValue(name,20).trim();
  if(!value||Array.from(value).reduce((n,ch)=>n+(ch.codePointAt(0)<128?1:2),0)>20)throw Error("無效子女名稱");
  saveChild(db,row,{...child,name:value,bornAt:Math.floor(now/1000)});
  return {childId,name:value};
 }));
}
export function rankFamilyChildren(db,rules,jobs,now){
 return tx(db,()=>{const removed=[],independent=[];for(const row of db.prepare("SELECT * FROM family_children ORDER BY id").all()){
  const child=JSON.parse(row.data_json),out=childRankingOutcome(rules,child,Math.floor(now/1000));
  if(out.startsWith("remove-")){db.prepare("DELETE FROM family_children WHERE id=?").run(row.id);removed.push({id:row.id,reason:out});}
  else if(out==="independence"){const job=independentJob(rules,child,jobs);saveChild(db,row,{...child,independent:true,job});independent.push({id:row.id,job});}
 }return {removed,independent};});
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
