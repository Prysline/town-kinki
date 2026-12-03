import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {STAT_KEYS,parseLegacyJobs,decodeLegacyText} from "../src/engine.mjs";
import {initHousingTables,buildHouse,parseHouseCatalog,sellHouse} from "../src/housing.mjs";
import {initTownMapTable,storeTownMap,readTownMap} from "../src/town-storage.mjs";
import {initBankTables,setBankActorDailyHook,settleBankInterest,settleBankInterestInTransaction} from "../src/banking.mjs";
import {parseEnterpriseRules} from "../src/enterprise-source.mjs";
import {parseResaleRules} from "../src/enterprise-resale-source.mjs";
import {initLegacyInventoryTables,listLegacyInventoryItems} from "../src/legacy-inventory.mjs";
import {initGiftTables,listGiftSources,convertToGift,sendGift} from "../src/gift-shop.mjs";
import {initRecycleTables,listRecycleSellable,sellToRecycle,buyFromRecycle} from "../src/recycle.mjs";
import {initLegacyItemUseTables,supportsLegacyItemUse,useLegacyItem} from "../src/legacy-item-use.mjs";
import {retailItemDetails,parseLegacyRetailCatalog,initRetailTables,ensureRetailDay,buyRetailItem} from "../src/retail.mjs";
import {initWholesaleTables} from "../src/wholesale.mjs";
import {initEnterpriseTables,buildExtraEnterprise,remodelExtraEnterprise,enterpriseOverview,mutateEnterprise,settleEnterpriseIncomeInTransaction,settleEnterpriseAccessInTransaction,resaleOverview,mutateResale,manufacturingOverview,previewManufacturing,produceManufacturing} from "../src/enterprise-store.mjs";
const src=n=>decodeLegacyText(readFileSync(new URL("../../"+n,import.meta.url)));
const rules=parseEnterpriseRules(src("command.pl"),src("unei_2.pl"),src("kaishiya.pl"),src("original_house.cgi"));
const catalog=parseHouseCatalog(src("town_ini.cgi"),src("command.pl")),jobs=parseLegacyJobs(src("dat_dir/job.cgi"));
const stats=Object.fromEntries(STAT_KEYS.map(k=>[k,10000])),today="2026-11-28",now=1795852800000;
function setup(){
 const db=new DatabaseSync(":memory:");
 db.exec("PRAGMA foreign_keys=ON;CREATE TABLE users(id INTEGER PRIMARY KEY,username TEXT);CREATE TABLE characters(id INTEGER PRIMARY KEY,user_id INTEGER UNIQUE REFERENCES users(id) ON DELETE CASCADE,name TEXT,town_id INTEGER,money INTEGER,bank INTEGER,stats_json TEXT);INSERT INTO users VALUES(1,'a'),(2,'b'),(3,'c');");
 for(const id of [1,2,3])db.prepare("INSERT INTO characters VALUES(?,?,?,3,200000000,200000000,?)").run(id,id,"居民"+id,JSON.stringify(stats));
 initTownMapTable(db);initHousingTables(db);initBankTables(db);initEnterpriseTables(db);
 storeTownMap(db,3,{tiles:Array(192).fill("空地")},"web-edited");
 buildHouse(db,catalog,1,{row:0,column:0},{image:"house/kamakura.gif",interiorRank:3,payment:"cash"},now);
 return db;
}
const build=(db,kind,column,requestId)=>buildExtraEnterprise(db,rules,catalog,1,{kind,image:"house/kamakura.gif",row:0,column,payment:"cash",requestId,now,today});
test("HS-03 SQLite extra buildings: original quote, one per type, map, replay, retained company data on sale",()=>{
 const db=setup();try{
 const op=build(db,"operation",1,"build_operation");assert.equal(op.quote.total,7000000);
 assert.equal(readTownMap(db,3).tiles[1],"webhouse_"+op.houseId+"=空地");
 assert.equal(build(db,"operation",1,"build_operation").replayed,true);
 assert.throws(()=>build(db,"operation",2,"build_duplicate"),/種類/);
 const co=build(db,"corporation",2,"build_corporation");assert.equal(co.quote.total,16000000);
 assert.equal(enterpriseOverview(db,rules,jobs,1,co.houseId).employeeLimit,3);
 assert.equal(enterpriseOverview(db,rules,jobs,2,co.houseId).canTrain,false);
 sellHouse(db,catalog,1,op.houseId,now+1);
 assert.equal(readTownMap(db,3).tiles[1],"空地");
 assert.equal(db.prepare("SELECT COUNT(*) n FROM enterprise_employees WHERE kind='operation'").get().n,1);
 const rebuilt=build(db,"operation",1,"rebuild_operation");assert.notEqual(rebuilt.houseId,op.houseId);
 assert.equal(enterpriseOverview(db,rules,jobs,1,rebuilt.houseId).employees.length,1);
 }finally{db.close();}
});
test("HS-04 SQLite fee A, owner authorization, receipt replay and fault atomicity",()=>{
 const db=setup();try{
 const h=build(db,"operation",1,"build_operation");
 const args={houseId:h.houseId,action:"train",indices:[0],stat:"kokugo",amount:10,payment:"cash",requestId:"train_once",now,today};
 assert.throws(()=>mutateEnterprise(db,rules,jobs,2,args),/權限/);
 const c=()=>db.prepare("SELECT money,bank,stats_json FROM characters WHERE user_id=1").get();
 const before=c();db.exec("CREATE TRIGGER reject_receipt BEFORE INSERT ON enterprise_receipts BEGIN SELECT RAISE(ABORT,'fault');END;");
 assert.throws(()=>mutateEnterprise(db,rules,jobs,1,args),/fault/);assert.deepEqual(c(),before);
 db.exec("DROP TRIGGER reject_receipt");
 assert.equal(mutateEnterprise(db,rules,jobs,1,args).cost,20000);assert.equal(c().money,before.money-20000);
 assert.equal(mutateEnterprise(db,rules,jobs,1,args).replayed,true);assert.equal(c().money,before.money-20000);
 assert.equal(JSON.parse(c().stats_json).kokugo,9990);
 assert.throws(()=>mutateEnterprise(db,rules,jobs,1,{...args,requestId:"train_again"}),/間隔/);
 }finally{db.close();}
});
test("HS-04 SQLite income B owner and officers, atomic receipt and no second same-day payment",()=>{
 const db=setup();try{
 build(db,"operation",1,"build_operation");build(db,"corporation",2,"build_corporation");
 const update=db.prepare("UPDATE enterprise_employees SET data_json=? WHERE owner_user_id=1 AND kind=?");
 for(const [kind,job] of [["operation","A"],["corporation","B"]]){const row=JSON.parse(db.prepare("SELECT data_json FROM enterprise_employees WHERE kind=?").get(kind).data_json);update.run(JSON.stringify({...row,job,score:0}),kind);}
 db.prepare("INSERT INTO enterprise_officers VALUES(1,2,?)").run(now);
 const j=[{originalName:"A",salary:4000},{originalName:"B",salary:8000}];
 const balances=()=>db.prepare("SELECT bank FROM characters ORDER BY user_id").all().map(x=>x.bank);
 db.prepare("INSERT INTO bank_accounts(user_id,term_balance,last_interest_day) VALUES(2,0,?)").run("2026-11-27");
 db.prepare("INSERT INTO bank_tax_state(user_id,assessment_base,snapshot_day) VALUES(2,3000000,?)").run("2026-11-27");
 const before=balances(),run=()=>{db.exec("BEGIN IMMEDIATE");try{const r=settleEnterpriseIncomeInTransaction(db,j,1,today,now);db.exec("COMMIT");return r;}catch(e){db.exec("ROLLBACK");throw e;}};
 db.exec("CREATE TRIGGER reject_income BEFORE INSERT ON enterprise_income_days BEGIN SELECT RAISE(ABORT,'fault');END;");
 assert.throws(run,/fault/);assert.deepEqual(balances(),before);
 db.exec("DROP TRIGGER reject_income");
 assert.equal(run().ownerTotal,30000);assert.deepEqual(balances(),[before[0]+30000,before[1]+20000,before[2]]);
 assert.equal(run().replayed,true);assert.deepEqual(balances(),[before[0]+30000,before[1]+20000,before[2]]);
 assert.equal(db.prepare("SELECT snapshot_day FROM bank_tax_state WHERE user_id=2").get().snapshot_day,"2026-11-27");
 }finally{db.close();}
});

test("HS-04 original visit projects job; company officer permission and all employee education",()=>{
 const db=setup();try{
 const h=build(db,"corporation",1,"build_corporation");
 const common={houseId:h.houseId,now,today};
 assert.equal(enterpriseOverview(db,rules,jobs,2,h.houseId).employees[0].job,"");
 mutateEnterprise(db,rules,jobs,2,{...common,action:"open",requestId:"visit_original"});
 assert.ok(enterpriseOverview(db,rules,jobs,2,h.houseId).employees[0].job);
 mutateEnterprise(db,rules,jobs,1,{...common,action:"hire",requestId:"hire_employee"});
 db.prepare("INSERT INTO enterprise_officers VALUES(1,2,?)").run(now);
 const args={...common,action:"train-all",stat:"kokugo",amount:10,payment:"cash",requestId:"train_all_staff"};
 const before=db.prepare("SELECT money FROM characters WHERE user_id=2").get().money;
 assert.equal(mutateEnterprise(db,rules,jobs,2,args).cost,40000);
 assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=2").get().money,before-40000);
 assert.equal(enterpriseOverview(db,rules,jobs,1,h.houseId).employees.filter(e=>e.stats.kokugo===1).length,2);
 }finally{db.close();}
});

test("HS-03 approved remodel A: cash quote, unchanged, explicit same image, owner, replay and rollback",()=>{
 const db=setup();try{
 const h=build(db,"operation",1,"build_operation");
 const args={houseId:h.houseId,image:"house/kamakura.gif",requestId:"remodel_once",now,today};
 const cash=()=>db.prepare("SELECT money FROM characters WHERE user_id=1").get().money;
 const house=()=>db.prepare("SELECT * FROM houses WHERE id=?").get(h.houseId);
 const events=()=>db.prepare("SELECT COUNT(*) n FROM house_remodel_events").get().n;
 const before=cash(),old=house(),map=readTownMap(db,3).tiles;
 assert.throws(()=>remodelExtraEnterprise(db,rules,catalog,2,args),/擁有/);
 assert.throws(()=>remodelExtraEnterprise(db,rules,catalog,1,{...args,houseId:1}),/追加建物/);
 assert.throws(()=>remodelExtraEnterprise(db,rules,catalog,1,{...args,image:"invalid"}),/外觀/);
 assert.equal(remodelExtraEnterprise(db,rules,catalog,1,{...args,image:"",requestId:"remodel_unchanged"}).quote.total,0);
 assert.equal(cash(),before);assert.equal(events(),0);
 db.prepare("UPDATE characters SET money=999999 WHERE user_id=1").run();
 assert.throws(()=>remodelExtraEnterprise(db,rules,catalog,1,args),/現金不足/);
 assert.equal(cash(),999999);assert.equal(events(),0);
 db.prepare("UPDATE characters SET money=1000000 WHERE user_id=1").run();
 db.exec("CREATE TRIGGER reject_remodel_receipt BEFORE INSERT ON enterprise_receipts BEGIN SELECT RAISE(ABORT,'fault');END;");
 assert.throws(()=>remodelExtraEnterprise(db,rules,catalog,1,args),/fault/);
 assert.equal(cash(),1000000);assert.deepEqual(house(),old);assert.equal(events(),0);
 db.exec("DROP TRIGGER reject_remodel_receipt");
 const result=remodelExtraEnterprise(db,rules,catalog,1,args);
 assert.equal(result.quote.appearanceWan,100);assert.equal(result.quote.total,1000000);assert.equal(cash(),0);
 assert.equal(events(),1);assert.deepEqual(house(),old);assert.deepEqual(readTownMap(db,3).tiles,map);
 assert.equal(remodelExtraEnterprise(db,rules,catalog,1,args).replayed,true);
 assert.throws(()=>remodelExtraEnterprise(db,rules,catalog,1,{...args,image:""}),/識別碼衝突/);
 assert.equal(cash(),0);assert.equal(events(),1);
 }finally{db.close();}
});

test("HS-04 active bank daily hook: source order, no passive recipient payout, skipped days once, rollback and replay",()=>{
 const db=setup();try{
 const j=[{originalName:"A",salary:4000},{originalName:"B",salary:8000}];
 setBankActorDailyHook(db,(id,day,time)=>settleEnterpriseAccessInTransaction(db,j,id,day,time));
 const previous="2026-11-25";
 settleBankInterest(db,1,previous,now-3*86400000);
 settleBankInterest(db,2,previous,now-3*86400000);
 build(db,"operation",1,"build_operation");
 build(db,"corporation",2,"build_corporation");
 // Controlled preparation of previously stored employee jobs; the actual daily path is shared.
 for(const [kind,job] of [["operation","A"],["corporation","B"]]){
  const row=JSON.parse(db.prepare("SELECT data_json FROM enterprise_employees WHERE kind=?").get(kind).data_json);
  db.prepare("UPDATE enterprise_employees SET data_json=? WHERE kind=?").run(JSON.stringify({...row,job,score:0}),kind);
 }
 db.prepare("INSERT INTO enterprise_officers VALUES(1,2,?)").run(now);
 db.prepare("UPDATE enterprise_access_days SET last_access_day=?").run(previous);
 db.prepare("UPDATE bank_accounts SET last_interest_day=?").run(previous);
 db.prepare("UPDATE characters SET bank=1000000").run();
 const amounts=()=>db.prepare("SELECT bank FROM characters ORDER BY user_id").all().map(r=>r.bank);
 const access=()=>db.prepare("SELECT last_access_day FROM enterprise_access_days WHERE user_id=1").get().last_access_day;
 // A passive financial recipient may settle interest but must not mark a town visit.
 db.exec("BEGIN IMMEDIATE");settleBankInterestInTransaction(db,2,today,now);db.exec("COMMIT");
 assert.deepEqual(amounts(),[1000000,1005000,1000000]);
 assert.equal(db.prepare("SELECT last_access_day FROM enterprise_access_days WHERE user_id=2").get().last_access_day,previous);
 db.exec("CREATE TRIGGER reject_daily_access BEFORE UPDATE ON enterprise_access_days BEGIN SELECT RAISE(ABORT,'fault');END;");
 assert.throws(()=>settleBankInterest(db,1,today,now),/fault/);
 assert.deepEqual(amounts(),[1000000,1005000,1000000]);assert.equal(access(),previous);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM enterprise_income_days").get().n,0);
 assert.equal(db.prepare("SELECT last_interest_day FROM bank_accounts WHERE user_id=1").get().last_interest_day,previous);
 db.exec("DROP TRIGGER reject_daily_access");
 settleBankInterest(db,1,today,now);
 assert.deepEqual(amounts(),[1035000,1025000,1000000]);assert.equal(access(),today);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM enterprise_income_days").get().n,1);
 const actions=db.prepare("SELECT action FROM bank_ledger WHERE user_id=1 ORDER BY id").all().map(r=>r.action);
 assert.deepEqual(actions.slice(-3),["普通存款利息","運營公司收入","股份有限公司收入"]);
 settleBankInterest(db,1,today,now);assert.deepEqual(amounts(),[1035000,1025000,1000000]);
 assert.equal(db.prepare("SELECT last_access_day FROM enterprise_access_days WHERE user_id=2").get().last_access_day,previous);
 settleBankInterest(db,2,today,now);
 assert.deepEqual(amounts(),[1035000,1025000,1000000]);
 assert.equal(db.prepare("SELECT last_access_day FROM enterprise_access_days WHERE user_id=2").get().last_access_day,today);
 const town=src("town_maker.cgi"),login=town.slice(town.indexOf("sub login_view {"));
 assert.match(login,/if \(\$access_time ne "\$date"\)\{[\s\S]*?&kodomo_siokuri;\s*&unei_siokuri2;\s*&unei_siokuri3;/);
 }finally{db.close();}
});

test("HS-04 original company board rules: membership, privacy, owner actions, retention and receipt rollback",()=>{
 const db=setup();try{
  const h=build(db,"corporation",1,"build_corporation_board");
  let serial=0;
  const run=(id,data)=>mutateEnterprise(db,rules,jobs,id,{houseId:h.houseId,requestId:"company_board_"+(++serial),now:now+serial,today,...data});
  const view=id=>enterpriseOverview(db,rules,jobs,id,h.houseId);
  assert.equal(view(2).board.member,null);
  assert.throws(()=>run(2,{action:"board-post",board:"member",body:"private"}),/權限/);
  const request=run(2,{action:"board-post",board:"public",body:"申請",status:"join",requestId:"board_join_02"});
  assert.equal(run(2,{action:"board-post",board:"public",body:"申請",status:"join",requestId:"board_join_02"}).replayed,true);
  assert.equal(view(1).board.public.length,1);assert.equal(view(1).board.unread,true);
  assert.throws(()=>run(3,{action:"board-approve",board:"public",seq:request.seq}),/屋主/);
  db.exec("CREATE TRIGGER board_fault BEFORE INSERT ON enterprise_receipts BEGIN SELECT RAISE(ABORT,'fault');END;");
  assert.throws(()=>run(1,{action:"board-approve",board:"public",seq:request.seq}),/fault/);
  assert.equal(view(2).canTrain,false);assert.equal(view(1).board.public[0].status,"join");
  db.exec("DROP TRIGGER board_fault");
  run(1,{action:"board-approve",board:"public",seq:request.seq});
  assert.equal(view(2).canTrain,true);assert.equal(view(2).employeeLimit,6);assert.equal(view(1).board.public[0].status,"accepted");
  assert.throws(()=>run(1,{action:"board-approve",board:"public",seq:request.seq}),/申請/);
  for(let i=0;i<5;i++)run(1,{action:"hire"});
  assert.equal(view(1).employees.length,6);
  run(2,{action:"board-post",board:"member",body:"會員訊息"});
  assert.equal(view(3).board.member,null);assert.equal(view(1).board.member[0].body,"會員訊息");
  const leave=run(2,{action:"board-post",board:"member",body:"退會",status:"leave"});
  run(1,{action:"board-approve",board:"member",seq:leave.seq});
  assert.equal(view(2).canTrain,false);assert.equal(view(1).employeeLimit,3);assert.equal(view(1).employees.length,6);
  const again=run(2,{action:"board-post",board:"public",body:"再次加入",status:"join"});
  run(1,{action:"board-approve",board:"public",seq:again.seq});
  run(1,{action:"board-dismiss",targetId:2,body:"公告"});
  assert.equal(view(1).board.public[0].status,"dismissed");assert.equal(view(2).canTrain,false);
  assert.throws(()=>run(2,{action:"board-delete",board:"public",seq:again.seq}),/屋主/);
  for(let i=0;i<31;i++)run(3,{action:"board-post",board:"public",body:"留言"+i});
  const latest=view(1).board.public;assert.equal(latest.length,30);
  run(1,{action:"board-delete",board:"public",seq:latest[0].seq});
  assert.equal(view(1).board.public.length,29);
  assert.throws(()=>run(3,{action:"board-post",board:"public",body:"字".repeat(501)}),/長度/);
  run(3,{action:"board-post",board:"public",body:"a".repeat(1000)});
  assert.equal(view(1).board.public[0].body.length,1000);
  run(1,{action:"board-open"});assert.equal(view(1).board.unread,false);
 }finally{db.close();}
});
test("HS-04 original configured ten officer cap is enforced on approval",()=>{
 const db=setup();try{
  const h=build(db,"corporation",1,"build_corp_cap");
  for(let id=4;id<=11;id++){
   db.prepare("INSERT INTO users VALUES(?,?)").run(id,"extra"+id);
   db.prepare("INSERT INTO characters VALUES(?,?,?,3,200000000,200000000,?)").run(id,id,"居民"+id,JSON.stringify(stats));
  }
  for(let id=2;id<=10;id++)db.prepare("INSERT INTO enterprise_officers VALUES(?,?,?)").run(1,id,now+id);
  const args={houseId:h.houseId,now,today};
  const request=mutateEnterprise(db,rules,jobs,11,{...args,action:"board-post",board:"public",body:"申請",status:"join",requestId:"cap_request"});
  assert.throws(()=>mutateEnterprise(db,rules,jobs,1,{...args,action:"board-approve",board:"public",seq:request.seq,requestId:"cap_approve"}),/上限/);
  assert.equal(enterpriseOverview(db,rules,jobs,1,h.houseId).officerIds.length,10);
  assert.equal(enterpriseOverview(db,rules,jobs,1,h.houseId).employeeLimit,30);
 }finally{db.close();}
});

test("HS-03 resale transaction: whole item moves, private storage, single cash payment, owner retrieval, replay, receipt rollback",()=>{
 const db=setup();try{
  initLegacyInventoryTables(db);initLegacyItemUseTables(db);
  const h=build(db,"resale",1,"build_resale");
  const rr=parseResaleRules(src("basic.cgi"),src("mothimonohanbai.cgi"),src("town_ini.cgi"));
  const put=(name,line)=>{
   const f=Array(33).fill("0");f[0]="書籍";f[1]=name;f[9]="無";f[17]="1000";f[21]="10";f[22]="回";f[23]="10";f[30]=String(Math.floor(now/1000)-60);f[31]="100";
   return Number(db.prepare("INSERT INTO legacy_inventory_items(user_id,original_id,source_line,category,original_name,effect,durability,durability_unit,purchased_at,last_used_at,raw_fields_json) VALUES(1,'__web_store__',?,?,?,?,?,?,?,?,?)").run(line,f[0],f[1],f[9],10,"回",Number(f[30]),0,JSON.stringify(f)).lastInsertRowid);
  };
  const first=put("書本",6000001),second=put("倉庫書本",6000002);
  const cash=id=>db.prepare("SELECT money FROM characters WHERE user_id=?").get(id).money;
  const bank=id=>db.prepare("SELECT bank FROM characters WHERE user_id=?").get(id).bank;
  const run=(id,args)=>mutateResale(db,rr,id,{houseId:h.houseId,now,today,...args});
  assert.equal(resaleOverview(db,rr,1,h.houseId,now).sources.length,2);
  assert.throws(()=>run(2,{action:"list",itemId:first,requestId:"resale_unauth"}),/屋主/);
  const listed=run(1,{action:"list",itemId:first,price:2000,requestId:"resale_list_1"});
  const stored=run(1,{action:"store",itemId:second,requestId:"resale_store_1"});
  assert.equal(resaleOverview(db,rr,2,h.houseId,now).items.length,1);
  assert.equal(resaleOverview(db,rr,1,h.houseId,now).items.length,2);
  assert.throws(()=>run(2,{action:"buy",listingId:stored.listingId,requestId:"resale_denied"}),/找不到/);
  const b=cash(2),s=bank(1),args={action:"buy",listingId:listed.listingId,requestId:"resale_buy_1"};
  db.exec("CREATE TRIGGER resale_fault BEFORE INSERT ON enterprise_receipts BEGIN SELECT RAISE(ABORT,'fault');END;");
  assert.throws(()=>run(2,args),/fault/);assert.equal(cash(2),b);assert.equal(bank(1),s);
  assert.equal(resaleOverview(db,rr,2,h.houseId,now).items.length,1);
  db.exec("DROP TRIGGER resale_fault");
  const bought=run(2,args);assert.equal(bought.cashDebit,2000);assert.equal(cash(2),b-2000);assert.equal(bank(1),s+2000);
  assert.equal(run(2,args).replayed,true);assert.equal(cash(2),b-2000);
  assert.equal(db.prepare("SELECT durability FROM legacy_inventory_items WHERE id=?").get(bought.itemId).durability,10);
  assert.throws(()=>run(3,{...args,requestId:"resale_sold"}),/找不到/);
  const before=cash(1),ownerBank=bank(1);
  assert.equal(run(1,{action:"buy",listingId:stored.listingId,requestId:"resale_retrieve"}).cashDebit,0);
  assert.equal(cash(1),before);assert.equal(bank(1),ownerBank);
  assert.equal(resaleOverview(db,rr,1,h.houseId,now).items.length,0);
 }finally{db.close();}
});

test("HS-04 production persistence: source stock above 100, daily, receipt, rollback and no invented fee",()=>{
 const db=setup();try{
  initWholesaleTables(db);
  const h=build(db,"corporation",1,"build_corp_make");
  db.prepare("INSERT INTO player_shops VALUES(1,1,'書籍','製造商店',?)").run(now);
  const row=JSON.parse(db.prepare("SELECT data_json FROM enterprise_employees WHERE kind='corporation'").get().data_json);
  row.stats.kokugo=20000;row.foodTenths=1000;
  db.prepare("UPDATE enterprise_employees SET data_json=? WHERE kind='corporation'").run(JSON.stringify(row));
  const v=manufacturingOverview(db,1,h.houseId,today);
  assert.equal(v.materials.stats.kokugo,2000);assert.equal(v.canProduce,true);
  assert.throws(()=>manufacturingOverview(db,2,h.houseId,today),/屋主/);
  const input={name:"原創 書",comment:"產品",stats:{kokugo:10},calorieTenths:5,stock:150,durability:1,price:10};
  const p=previewManufacturing(db,1,h.houseId,input,today);
  assert.equal(p.quote.maximum,200);assert.equal(p.quote.stock,150);
  const args={houseId:h.houseId,input,signature:p.signature,requestId:"manufacture_one",now,today};
  const before=db.prepare("SELECT money,bank FROM characters WHERE user_id=1").get();
  db.exec("CREATE TRIGGER make_fault BEFORE INSERT ON enterprise_receipts BEGIN SELECT RAISE(ABORT,'fault');END;");
  assert.throws(()=>produceManufacturing(db,1,args),/fault/);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM player_manufactured_stock").get().n,0);
  db.exec("DROP TRIGGER make_fault");
  const result=produceManufacturing(db,1,args);
  assert.equal(result.productName,"原創書 1");
  assert.equal(db.prepare("SELECT quantity FROM player_shop_all_stock").get().quantity,150);
  const f=JSON.parse(db.prepare("SELECT raw_fields_json FROM player_manufactured_stock").get().raw_fields_json);
  assert.equal(f[25],"0.5");
  assert.deepEqual(db.prepare("SELECT money,bank FROM characters WHERE user_id=1").get(),before);
  assert.equal(produceManufacturing(db,1,args).replayed,true);
  assert.throws(()=>produceManufacturing(db,1,{...args,requestId:"manufacture_again"}),/本日/);
  assert.equal(manufacturingOverview(db,1,h.houseId,today).canProduce,false);
  assert.equal(manufacturingOverview(db,1,h.houseId,"2026-11-29").nextSequence,2);
 }finally{db.close();}
});

test("HS-03 resale received gift and ordinary item origins, credit exact debit, owner card check, private warehouse lifecycle",()=>{
 const db=setup();try{
  initLegacyInventoryTables(db);initLegacyItemUseTables(db);initGiftTables(db);initRecycleTables(db);
  const h=build(db,"resale",1,"resale_special_build");
  const rr=parseResaleRules(src("basic.cgi"),src("mothimonohanbai.cgi"),src("town_ini.cgi"));
  const put=(id,line,{name="書本",category="書籍",effect="無",unit="回",days=10,elapsed=120,note="備考",origin="__web_store__"}={})=>{
   const f=Array(33).fill("0");
   f[0]=category;f[1]=name;f[9]=effect;f[17]="1000";f[21]=String(days);f[22]=unit;f[23]="10";f[29]=note;f[30]=String(Math.floor(now/1000)-elapsed);f[31]="100";
   return Number(db.prepare("INSERT INTO legacy_inventory_items(user_id,original_id,source_line,category,original_name,effect,durability,durability_unit,purchased_at,last_used_at,raw_fields_json) VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(id,origin,line,f[0],f[1],f[9],days,unit,Number(f[30]),0,JSON.stringify(f)).lastInsertRowid);
  };
  const normal=put(1,6100001),received=put(1,6100002,{name:"禮物",category:"ギフト商品",origin:"__web_gift__",note:"備考。贈り物です。"});
  const outgoing=put(1,6100003,{name:"未寄",category:"ギフト"});
  const car=put(1,6100004,{name:"自転車",category:"乗り物",note:"※移動手段です。",origin:"__web_retail__"});
  const insured=put(1,6100005,{name:"健康保険",category:"日用品",unit:"日",elapsed:86400});
  const coupon=put(1,6100006,{name:"クーポン"});
  const otherCard=put(3,6100007,{name:"クレジットカード",category:"日用品",effect:"クレジット",unit:"日"});
  put(2,6100008,{name:"クレジットカード",category:"日用品",effect:"クレジット",unit:"日"});
  put(2,6100009,{name:"金卡",category:"日用品",effect:"クレジット",unit:"日",days:1,elapsed:86400});
  const run=(id,args,houseId=h.houseId,time=now)=>mutateResale(db,rr,id,{houseId,now:time,today,...args});
  const sources=resaleOverview(db,rr,1,h.houseId,now).sources;
  assert.deepEqual(sources.map(x=>x.itemId),[normal,received]);
  for(const itemId of [outgoing,car,insured,coupon])assert.throws(()=>run(1,{action:"list",itemId,requestId:"resale_special_"+itemId}),/尚未接通/);
  const listing=run(1,{action:"list",itemId:normal,price:3000,requestId:"resale_card_listing"});
  const stored=run(1,{action:"store",itemId:received,requestId:"resale_gift_storage"});
  const cash=id=>db.prepare("SELECT money FROM characters WHERE user_id=?").get(id).money;
  const bank=id=>db.prepare("SELECT bank FROM characters WHERE user_id=?").get(id).bank;
  const b=cash(2),bb=bank(2),sb=bank(1);
  const args={action:"buy",listingId:listing.listingId,payment:"credit"};
  for(const cardSourceLine of [6100007,6100009,999])assert.throws(()=>run(2,{...args,cardSourceLine,requestId:"resale_card_no_"+cardSourceLine}),/信用卡/);
  assert.equal(cash(2),b);assert.equal(bank(2),bb);assert.equal(bank(1),sb);
  const good={...args,cardSourceLine:6100008,requestId:"resale_card_yes"};
  const bought=run(2,good);assert.equal(bought.bankDebit,3000);assert.equal(bought.cashDebit,0);
  assert.equal(cash(2),b);assert.equal(bank(2),bb-3000);assert.equal(bank(1),sb+3000);
  assert.equal(run(2,good).replayed,true);assert.equal(bank(2),bb-3000);
  const held=listLegacyInventoryItems(db,2,50,null,now).find(x=>x.sourceLine===bought.sourceLine);
  assert.equal(held.readOnly,false);assert.equal(held.origin,"resale");
  assert.ok(listGiftSources(db,2,now).some(x=>x.sourceLine===bought.sourceLine&&x.canConvert));
  assert.ok(listRecycleSellable(db,2,now).some(x=>x.sourceLine===bought.sourceLine));
  const converted=convertToGift(db,2,{sourceLine:bought.sourceLine,quantity:0,requestId:"resale_convert_gift",now,hasBuilding:()=>true});
  assert.equal(converted.giftSourceLine,bought.sourceLine);
  sellHouse(db,catalog,1,h.houseId,now+1);
  const rebuilt=build(db,"resale",1,"resale_rebuild");
  assert.notEqual(h.houseId,rebuilt.houseId);
  assert.equal(resaleOverview(db,rr,1,rebuilt.houseId,now).items.length,1);
  assert.equal(resaleOverview(db,rr,2,rebuilt.houseId,now).items.length,0);
  const recovered=run(1,{action:"buy",listingId:stored.listingId,requestId:"resale_recover_gift"},rebuilt.houseId);
  const row=db.prepare("SELECT * FROM legacy_inventory_items WHERE id=?").get(recovered.itemId);
  assert.equal(row.category,"ギフト商品");assert.equal(JSON.parse(row.raw_fields_json)[29],"備考。");
  assert.equal(recovered.cashDebit,0);
 }finally{db.close();}
});

test("HS-03 resale price change preserves exact original item effect price provenance, including repeated transfer",()=>{
 const db=setup();try{
  initLegacyInventoryTables(db);initLegacyItemUseTables(db);
  const h=build(db,"resale",1,"resale_provenance_build");
  const rr=parseResaleRules(src("basic.cgi"),src("mothimonohanbai.cgi"),src("town_ini.cgi"));
  const raw=src("dat_dir/syouhin.cgi").split(/\r?\n/).map(l=>l.split("<>")).find(f=>f[0]==="薬"&&f[1]==="ランダム品").slice(0,33);
  raw[30]=String(Math.floor(now/1000)-120);raw[31]="100";
  const id=Number(db.prepare("INSERT INTO legacy_inventory_items(user_id,original_id,source_line,category,original_name,effect,durability,durability_unit,purchased_at,last_used_at,raw_fields_json) VALUES(1,'__web_retail__',6200001,?,?,?,?,?,?,0,?)").run(raw[0],raw[1],raw[9],Number(raw[21]),raw[22],Number(raw[30]),JSON.stringify(raw)).lastInsertRowid);
  const run=(uid,args,time=now)=>mutateResale(db,rr,uid,{houseId:h.houseId,now:time,today,...args});
  const listing=run(1,{action:"list",itemId:id,price:12345,requestId:"resale_prov_list"});
  const bought=run(1,{action:"buy",listingId:listing.listingId,requestId:"resale_prov_retrieve"});
  const row=db.prepare("SELECT * FROM legacy_inventory_items WHERE id=?").get(bought.itemId);
  assert.equal(row.resale_source_price,2000000);
  assert.equal(JSON.parse(row.raw_fields_json)[17],"12345");
  assert.equal(supportsLegacyItemUse(JSON.parse(row.raw_fields_json)),false);
  assert.equal(listLegacyInventoryItems(db,1,50,retailItemDetails,now).find(x=>x.sourceLine===bought.sourceLine).details.randomizedEffects,true);
  const listedAgain=run(1,{action:"list",itemId:bought.itemId,price:54321,requestId:"resale_prov_list2"},now+60000);
  const buyAgain=run(2,{action:"buy",listingId:listedAgain.listingId,requestId:"resale_prov_buy2"},now+60000);
  const next=db.prepare("SELECT * FROM legacy_inventory_items WHERE id=?").get(buyAgain.itemId);
  assert.equal(next.resale_source_price,2000000);
  assert.equal(JSON.parse(next.raw_fields_json)[17],"54321");
  assert.equal(listLegacyInventoryItems(db,2,50,retailItemDetails,now+60000).find(x=>x.sourceLine===buyAgain.sourceLine).details.randomizedEffects,true);
 }finally{db.close();}
});

test("A13.40 原版改價食品：真購入、闇市、拆禮、寄送、回收、再上架及實際使用保持原始價格證據",()=>{
 const db=setup();try{
  initLegacyItemUseTables(db);initGiftTables(db);initRecycleTables(db);initRetailTables(db);
  db.exec("ALTER TABLE characters ADD COLUMN body_energy INTEGER NOT NULL DEFAULT 1000; ALTER TABLE characters ADD COLUMN brain_energy INTEGER NOT NULL DEFAULT 1000; ALTER TABLE characters ADD COLUMN recovered_at INTEGER NOT NULL DEFAULT 0; ALTER TABLE characters ADD COLUMN health_index INTEGER NOT NULL DEFAULT 50; ALTER TABLE characters ADD COLUMN weight REAL NOT NULL DEFAULT 65; ALTER TABLE characters ADD COLUMN height INTEGER NOT NULL DEFAULT 170; ALTER TABLE characters ADD COLUMN bmi REAL NOT NULL DEFAULT 22.5; ALTER TABLE characters ADD COLUMN last_meal_at INTEGER NOT NULL DEFAULT 0;");
  db.prepare("UPDATE characters SET recovered_at=?").run(now);
  const h=build(db,"resale",1,"a1340_build_resale");
  const rr=parseResaleRules(src("basic.cgi"),src("mothimonohanbai.cgi"),src("town_ini.cgi"));
  const goods=parseLegacyRetailCatalog(src("dat_dir/syouhin.cgi")).filter(x=>x.name==="笹かまぼこ");
  assert.equal(goods.length,1);assert.equal(goods[0].rawFields[17],"300");
  ensureRetailDay(db,goods,today,()=>0);
  const retail=buyRetailItem(db,1,goods,{shop:"depart1",sku:goods[0].sku,quantity:3,
   requestId:"a1340_paid_retail",now:now-60000,day:today,hasBuilding:()=>true});
  const row=(uid,line)=>db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=? AND source_line=?").get(uid,line);
  const fields=x=>JSON.parse(x.raw_fields_json);
  const run=(uid,args,time=now)=>mutateResale(db,rr,uid,{houseId:h.houseId,now:time,today,...args});
  const orig=row(1,retail.sourceLine);
  assert.equal(orig.category,"食料品");assert.equal(orig.durability,3);assert.equal(orig.resale_source_price,null);
  const listed=run(1,{action:"list",itemId:orig.id,price:1234,requestId:"a1340_reprice"});
  const retrieved=run(1,{action:"buy",listingId:listed.listingId,requestId:"a1340_retrieve"});
  assert.equal(row(1,retrieved.sourceLine).resale_source_price,300);
  const splitArgs={sourceLine:retrieved.sourceLine,quantity:2,requestId:"a1340_split",now,hasBuilding:()=>true};
  const gift=convertToGift(db,1,splitArgs);
  assert.notEqual(gift.giftSourceLine,retrieved.sourceLine);
  assert.equal(row(1,retrieved.sourceLine).durability,1);
  assert.equal(row(1,retrieved.sourceLine).resale_source_price,300);
  assert.equal(row(1,gift.giftSourceLine).resale_source_price,300);
  assert.equal(row(1,gift.giftSourceLine).durability,2);
  assert.equal(convertToGift(db,1,splitArgs).replayed,true);
  const sendArgs={sourceLine:gift.giftSourceLine,quantity:1,recipientName:"居民2",requestId:"a1340_send",now:now+1000};
  const sent=sendGift(db,1,sendArgs);
  assert.equal(sendGift(db,1,sendArgs).replayed,true);
  assert.equal(row(1,gift.giftSourceLine).durability,1);
  const received=row(2,sent.giftSourceLine);
  assert.equal(received.category,"ギフト商品");assert.equal(received.resale_source_price,300);
  assert.equal(fields(received)[17],"1234");assert.equal(fields(received)[31],"0");
  const later=now+1000+30*60000;
  const sellArgs={sourceLine:sent.giftSourceLine,requestId:"a1340_recycle_sell",now:later,hasBuilding:()=>true};
  db.exec("CREATE TRIGGER a1340_fail_shelf BEFORE INSERT ON recycle_listings BEGIN SELECT RAISE(ABORT,'provenance shelf fault'); END;");
  assert.throws(()=>sellToRecycle(db,2,sellArgs),/provenance shelf fault/);
  assert.deepEqual(row(2,sent.giftSourceLine),received);
  db.exec("DROP TRIGGER a1340_fail_shelf");
  const sold=sellToRecycle(db,2,sellArgs);
  assert.equal(sold.amount,0);assert.equal(row(2,sent.giftSourceLine),undefined);
  const shelf=db.prepare("SELECT * FROM recycle_listings WHERE id=?").get(sold.newListingId);
  assert.equal(shelf.category,"食料品");assert.equal(shelf.resale_source_price,300);assert.equal(fields(shelf)[17],"1234");
  const buyArgs={listingId:shelf.id,requestId:"a1340_recycle_buy",now:later,hasBuilding:()=>true};
  const bought=buyFromRecycle(db,1,buyArgs);
  assert.equal(buyFromRecycle(db,1,buyArgs).replayed,true);
  assert.throws(()=>buyFromRecycle(db,3,{...buyArgs,requestId:"a1340_third_buy"}),/已售出/);
  const item=row(1,bought.sourceLine);
  assert.equal(item.original_id,"__web_recycle__");assert.equal(item.resale_source_price,300);
  assert.equal(item.category,"食料品");assert.equal(fields(item)[17],"1234");
  assert.equal(supportsLegacyItemUse(fields(item)),false);
  assert.equal(supportsLegacyItemUse(fields(item),{originalId:item.original_id,resaleSourcePrice:300}),true);
  assert.equal(supportsLegacyItemUse(fields(item),{originalId:"old_import",resaleSourcePrice:300}),false);
  assert.equal(listLegacyInventoryItems(db,1,50,retailItemDetails,later).find(x=>x.sourceLine===bought.sourceLine).details.usage,"supported");
  const relisted=run(1,{action:"list",itemId:item.id,price:2345,requestId:"a1340_relist"},later+60000);
  const final=run(3,{action:"buy",listingId:relisted.listingId,requestId:"a1340_final_buy"},later+60000);
  const finalItem=row(3,final.sourceLine);
  assert.equal(finalItem.resale_source_price,300);assert.equal(fields(finalItem)[17],"2345");
  const forged=fields(finalItem);forged[11]="999";
  assert.equal(supportsLegacyItemUse(forged,{originalId:finalItem.original_id,resaleSourcePrice:300}),false);
  const before=JSON.parse(db.prepare("SELECT stats_json FROM characters WHERE user_id=3").get().stats_json);
  const applied=useLegacyItem(db,3,final.sourceLine,"a1340_eat",later+60000);
  assert.equal(applied.replayed,false);
  const after=JSON.parse(db.prepare("SELECT stats_json FROM characters WHERE user_id=3").get().stats_json);
  for(const k of STAT_KEYS)assert.equal(after[k],before[k]+(k==="tairyoku"?2:k==="kenkou"?5:0));
  assert.equal(db.prepare("SELECT remaining FROM legacy_item_usage WHERE user_id=3 AND source_line=?").get(final.sourceLine).remaining,0);
  assert.equal(useLegacyItem(db,3,final.sourceLine,"a1340_eat",later+60000).replayed,true);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM legacy_item_use_history WHERE user_id=3").get().n,1);
 }finally{db.close();}
});

test("A13.40 回收歷史貨架加法升級：原始價格缺證保留 NULL，不以貨架改價推測",()=>{
 const db=setup();try{
  initLegacyItemUseTables(db);initRecycleTables(db);
  db.exec("ALTER TABLE recycle_listings DROP COLUMN resale_source_price");
  db.prepare("INSERT INTO recycle_listings(seller_user_id,source_line,category,name,quantity,unit,unit_price,sale_price,raw_fields_json,created_at,status) VALUES(1,42,'食料品','歷史物品',1,'回',1,1,'[]',?,'active')").run(now);
  const old=db.prepare("SELECT * FROM recycle_listings").get();
  initRecycleTables(db);initRecycleTables(db);
  assert.deepEqual({...db.prepare("SELECT * FROM recycle_listings").get()},{...old,resale_source_price:null});
  const col=db.prepare("PRAGMA table_info(recycle_listings)").all().find(x=>x.name==="resale_source_price");
  assert.equal(col.type,"INTEGER");assert.equal(col.notnull,0);assert.equal(col.dflt_value,null);
 }finally{db.close();}
});

test("A13.42 historical transferred NULL is not promoted to original price at resale; newly transferred direct purchases preserve evidence",()=>{
 const db=setup();try{
  initLegacyItemUseTables(db);initGiftTables(db);initRecycleTables(db);initRetailTables(db);
  const h=build(db,"resale",1,"a1342_build");
  const rr=parseResaleRules(src("basic.cgi"),src("mothimonohanbai.cgi"),src("town_ini.cgi"));
  const goods=parseLegacyRetailCatalog(src("dat_dir/syouhin.cgi")).filter(x=>x.name==="笹かまぼこ");
  assert.equal(goods.length,1);assert.equal(goods[0].rawFields[17],"300");
  const row=(uid,line)=>db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=? AND source_line=?").get(uid,line);
  const run=(args,time=now)=>mutateResale(db,rr,1,{houseId:h.houseId,now:time,today,...args});
  // Historical rows are controlled migration fixtures, not claimed acquisitions.
  // Their current f17 might be an old asking price, even when it equals a catalog price.
  const old=(origin,line,category,price)=>{
   const f=[...goods[0].rawFields];f[0]=category;f[17]=String(price);
   if(category==="ギフト商品"){f[9]="食料品";f[31]="0";}
   f[21]="1";f[26]="0";f[30]=String(Math.floor(now/1000)-3600);
   // Inventory rows retain numeric unit value f31, unlike the unpurchased catalog.
   f[31]=category==="ギフト商品"?"0":"300";
   return Number(db.prepare("INSERT INTO legacy_inventory_items(user_id,original_id,source_line,category,original_name,effect,durability,durability_unit,purchased_at,last_used_at,raw_fields_json) VALUES(1,?,?,?,?,?,?,?,?,0,?)").run(origin,line,f[0],f[1],f[9],1,f[22],Number(f[30]),JSON.stringify(f)).lastInsertRowid);
  };
  for(const [i,origin,category,price] of [[1,"__web_gift__","ギフト商品",300],[2,"__web_recycle__","食料品",1234],[3,"__web_resale__","食料品",1234]]){
   const itemId=old(origin,6300000+i,category,price);
   const list=run({action:"list",itemId,price:2345,requestId:"a1342_old_list_"+i});
   assert.equal(db.prepare("SELECT source_price FROM enterprise_resale_items WHERE id=?").get(list.listingId).source_price,null);
   const bought=run({action:"buy",listingId:list.listingId,requestId:"a1342_old_buy_"+i});
   const held=row(1,bought.sourceLine);
   assert.equal(held.resale_source_price,null);assert.equal(JSON.parse(held.raw_fields_json)[17],"2345");
   const second=run({action:"list",itemId:held.id,price:3456,requestId:"a1342_old_relist_"+i},now+60000);
   assert.equal(db.prepare("SELECT source_price FROM enterprise_resale_items WHERE id=?").get(second.listingId).source_price,null);
  }
  // Direct source price captured on new gift and recycle transfers, before any resale.
  ensureRetailDay(db,goods,today,()=>0);
  const paid=buyRetailItem(db,1,goods,{shop:"depart1",sku:goods[0].sku,quantity:3,requestId:"a1342_paid",now:now-3600000,day:today,hasBuilding:()=>true});
  const original=row(1,paid.sourceLine);
  assert.equal(original.resale_source_price,null);assert.equal(original.durability,3);
  const gift=convertToGift(db,1,{sourceLine:paid.sourceLine,quantity:2,requestId:"a1342_gift",now,hasBuilding:()=>true});
  assert.equal(row(1,gift.giftSourceLine).resale_source_price,300);
  assert.equal(row(1,paid.sourceLine).resale_source_price,null);
  const sent=sendGift(db,1,{sourceLine:gift.giftSourceLine,quantity:1,recipientName:"居民2",requestId:"a1342_send",now});
  assert.equal(row(2,sent.giftSourceLine).resale_source_price,300);
  const sold=sellToRecycle(db,1,{sourceLine:paid.sourceLine,requestId:"a1342_direct_recycle",now,hasBuilding:()=>true});
  assert.equal(db.prepare("SELECT resale_source_price FROM recycle_listings WHERE id=?").get(sold.newListingId).resale_source_price,300);
  const recycled=buyFromRecycle(db,1,{listingId:sold.newListingId,requestId:"a1342_direct_buy",now,hasBuilding:()=>true});
  const recycledRow=row(1,recycled.sourceLine);assert.equal(recycledRow.resale_source_price,300);
  const repriced=run({action:"list",itemId:recycledRow.id,price:2345,requestId:"a1342_direct_reprice"},now+60000);
  const final=run({action:"buy",listingId:repriced.listingId,requestId:"a1342_direct_final"},now+60000);
  const finalRow=row(1,final.sourceLine);
  assert.equal(finalRow.resale_source_price,300);assert.equal(JSON.parse(finalRow.raw_fields_json)[17],"2345");
  assert.equal(supportsLegacyItemUse(JSON.parse(finalRow.raw_fields_json),{originalId:finalRow.original_id,resaleSourcePrice:300}),true);
 }finally{db.close();}
});
