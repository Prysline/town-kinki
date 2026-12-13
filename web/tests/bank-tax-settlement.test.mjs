import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {initBankTables,calculateWeeklyTax,recordBankEntry,BANK_TAX_DAY,bankTaxOverview,bankLedger,refreshBankTaxSnapshot,settleBankInterestInTransaction,settleBankInterest,setBankActorDailyHook} from "../src/banking.mjs";
import {createWeeklyTaxSettlement} from "../src/bank-tax-settlement.mjs";

const sunday="2026-11-22",monday="2026-11-23",tuesday="2026-11-24",now=2000;
const {settleWeeklyTax}=createWeeklyTaxSettlement({BANK_TAX_DAY,calculateWeeklyTax,recordBankEntry});
function fixture(){
  const db=new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE users(id INTEGER PRIMARY KEY,username TEXT NOT NULL,created_at INTEGER NOT NULL DEFAULT 0); CREATE TABLE characters(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL UNIQUE REFERENCES users(id),name TEXT UNIQUE NOT NULL,money INTEGER NOT NULL,bank INTEGER NOT NULL,kpoint INTEGER NOT NULL DEFAULT 0,created_at INTEGER NOT NULL DEFAULT 0); INSERT INTO users(id,username) VALUES(1,'alice'),(2,'bob'); INSERT INTO characters(user_id,name,money,bank,kpoint) VALUES(1,'甲',5000000,1000000,100),(2,'乙',5000000,1000,-3);");
  initBankTables(db);
  const balance=id=>db.prepare("SELECT bank FROM characters WHERE user_id=?").get(id).bank;
  const prior=id=>db.prepare("SELECT * FROM bank_tax_state WHERE user_id=?").get(id);
  const rows=id=>db.prepare("SELECT * FROM bank_tax_assessments WHERE user_id=? ORDER BY tax_day").all(id);
  return {db,balance,prior,rows};
}
test("M99 每週稅務：原前次稅基、當前 K 點、星期一唯一收據及本人隔離",()=>{
  const f=fixture();try{
    refreshBankTaxSnapshot(f.db,1,sunday);refreshBankTaxSnapshot(f.db,2,sunday);
    const prior=f.prior(1),other=f.prior(2);
    f.db.prepare("UPDATE characters SET money=9000000 WHERE user_id=1").run();
    f.db.exec("BEGIN IMMEDIATE");
    assert.equal(settleWeeklyTax(f.db,1,tuesday,now,prior),null);
    assert.equal(settleWeeklyTax(f.db,1,monday,now,{...prior,snapshot_day:monday}),null);
    const tax=settleWeeklyTax(f.db,1,monday,now,prior);
    assert.deepEqual(tax,{ratePercent:1,gross:60000,discount:30000,due:30000,paid:30000,unpaid:0,taxDay:monday});
    assert.equal(settleWeeklyTax(f.db,1,monday,now,prior),null);
    f.db.exec("COMMIT");
    assert.equal(f.balance(1),970000);assert.equal(f.balance(2),1000);
    assert.equal(f.rows(1).length,1);assert.equal(f.rows(1)[0].created_at,now);
    assert.equal(f.rows(1)[0].assessment_base,6000000);
    assert.equal(f.rows(2).length,0);assert.deepEqual(f.prior(1),prior);assert.deepEqual(f.prior(2),other);
    assert.deepEqual(bankLedger(f.db,1).map(x=>[x.action,x.debit]),[["每週納稅（K 點折扣）",30000]]);
  }finally{f.db.close();}
});
test("M99 每週稅務：原 Web 不足整筆保留欠稅及呼叫者交易回滾",()=>{
  const f=fixture();try{
    refreshBankTaxSnapshot(f.db,1,sunday);refreshBankTaxSnapshot(f.db,2,sunday);
    f.db.exec("BEGIN IMMEDIATE");
    const unpaid=settleWeeklyTax(f.db,2,monday,now,f.prior(2));
    assert.equal(unpaid.due,50010);assert.equal(unpaid.paid,0);assert.equal(unpaid.unpaid,50010);
    assert.equal(f.balance(2),1000);assert.deepEqual(bankLedger(f.db,2),[]);
    f.db.exec("COMMIT");
    assert.equal(f.rows(2)[0].kpoint,-3);assert.equal(bankTaxOverview(f.db,2).unpaidTotal,"50010");
    f.db.exec("BEGIN IMMEDIATE");
    settleWeeklyTax(f.db,1,monday,now,f.prior(1));
    assert.equal(f.balance(1),970000);f.db.exec("ROLLBACK");
    assert.equal(f.balance(1),1000000);assert.deepEqual(f.rows(1),[]);assert.deepEqual(bankLedger(f.db,1),[]);
    assert.equal(f.rows(2).length,1);
  }finally{f.db.close();}
});
test("M99 每週稅務：真銀行被動與本人結算、晚期失敗及 hook 原順序",()=>{
  const f=fixture();try{
    settleBankInterest(f.db,1,sunday,1000);settleBankInterest(f.db,2,sunday,1000);
    const calls=[];setBankActorDailyHook(f.db,(id,day,time)=>calls.push({id,day,time,tax:bankTaxOverview(f.db,id).lastAssessment?.paid}));
    f.db.exec("CREATE TRIGGER fail_m99_tax BEFORE INSERT ON bank_tax_assessments BEGIN SELECT RAISE(ABORT,'tax m99'); END;");
    assert.throws(()=>settleBankInterest(f.db,1,monday,now),/tax m99/);
    assert.equal(f.balance(1),1000000);assert.deepEqual(f.rows(1),[]);assert.deepEqual(bankLedger(f.db,1),[]);assert.deepEqual(calls,[]);
    f.db.exec("DROP TRIGGER fail_m99_tax; BEGIN IMMEDIATE");
    const passive=settleBankInterestInTransaction(f.db,2,monday,now);
    assert.equal(passive.tax.unpaid,50010);assert.equal(f.balance(2),1005);assert.deepEqual(calls,[]);
    f.db.exec("COMMIT");
    const active=settleBankInterest(f.db,1,monday,now);
    assert.equal(active.ordinary,5000);assert.equal(active.tax.paid,30000);assert.equal(f.balance(1),975000);
    assert.deepEqual(calls,[{id:1,day:monday,time:now,tax:30000}]);
    assert.deepEqual(bankLedger(f.db,1).map(x=>x.action),["每週納稅（K 點折扣）","普通存款利息"]);
    assert.equal(f.rows(1).length,1);assert.equal(f.rows(2).length,1);
  }finally{f.db.close();}
});
