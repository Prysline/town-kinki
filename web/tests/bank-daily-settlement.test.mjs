import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {initBankTables,bankOperation,bankLedger,bankOverview,bankTaxOverview,settleBankInterest,settleBankInterestInTransaction,settleActorBankInterestInTransaction,setBankActorDailyHook} from "../src/banking.mjs";

const sunday="2026-11-22",monday="2026-11-23";
function fixture(){
  const db=new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE users(id INTEGER PRIMARY KEY,username TEXT NOT NULL,created_at INTEGER NOT NULL DEFAULT 0); CREATE TABLE characters(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL UNIQUE REFERENCES users(id),name TEXT UNIQUE NOT NULL,money INTEGER NOT NULL,bank INTEGER NOT NULL,kpoint INTEGER NOT NULL DEFAULT 0,created_at INTEGER NOT NULL DEFAULT 0); INSERT INTO users(id,username) VALUES(1,'alice'),(2,'bob'); INSERT INTO characters(user_id,name,money,bank) VALUES(1,'甲',5000000,1000000),(2,'乙',100000,50000);");
  initBankTables(db);
  const snapshot=()=>Object.fromEntries(["characters","bank_accounts","bank_ledger","bank_loans","bank_tax_state","bank_tax_assessments"].map(table=>[table,db.prepare("SELECT * FROM "+table+" ORDER BY rowid").all()]));
  const seed=()=>{
    db.prepare("INSERT INTO bank_loans(user_id,principal,daily_payment,remaining_payments,original_payments,missed_attempts,last_attempt_day,borrowed_at) VALUES(1,100000,50000,2,2,0,?,100)").run(sunday);
    settleBankInterest(db,1,sunday,200);
    bankOperation(db,1,"termDeposit",1,sunday,300);
  };
  return {db,snapshot,seed};
}
test("M102 銀行每日結算：普通及定期利息、房貸、前次稅基與末次保存原序",()=>{
  const f=fixture();try{
    f.seed();
    assert.equal(bankTaxOverview(f.db,1).assessmentBase,5900000);
    const calls=[];
    setBankActorDailyHook(f.db,(id,day,now)=>calls.push([id,day,now,bankTaxOverview(f.db,id).assessmentBase,bankLedger(f.db,id).map(x=>x.action)]));
    const result=settleBankInterest(f.db,1,monday,400);
    assert.equal(result.ordinary,5000);assert.equal(result.term,10000);
    assert.deepEqual(result.repayment,{paid:true,amount:50000,remainingPayments:1});
    assert.equal(result.tax.due,59000);assert.equal(result.tax.paid,59000);
    const actions=["每週納稅","住宅貸款每日還款","超級定期利息","普通存款利息","超級定期存入"];
    assert.deepEqual(bankLedger(f.db,1).map(x=>x.action),actions);
    assert.equal(bankOverview(f.db,1).termBalance,1010000);
    assert.equal(f.db.prepare("SELECT bank FROM characters WHERE user_id=1").get().bank,896000);
    assert.equal(bankTaxOverview(f.db,1).assessmentBase,5856000);
    assert.deepEqual(calls,[[1,monday,400,5856000,actions]]);
    const before=f.snapshot();
    assert.deepEqual(settleBankInterest(f.db,1,monday,500),{ordinary:0,term:0,applied:false});
    assert.deepEqual(f.snapshot(),before);assert.equal(calls.length,2);
    assert.equal(f.db.prepare("SELECT bank FROM characters WHERE user_id=2").get().bank,50000);
  }finally{f.db.close();}
});
test("M102 銀行每日結算：被動與本人交易接線、缺角色及日期拒絕原契約",()=>{
  const f=fixture();try{
    settleBankInterest(f.db,1,sunday,100);
    const calls=[];setBankActorDailyHook(f.db,(...args)=>calls.push(args));
    const before=f.snapshot();
    f.db.exec("BEGIN IMMEDIATE");
    assert.deepEqual(settleBankInterestInTransaction(f.db,1,monday,200).ordinary,5000);
    assert.deepEqual(calls,[]);
    f.db.exec("ROLLBACK");assert.deepEqual(f.snapshot(),before);
    f.db.exec("BEGIN IMMEDIATE");
    assert.equal(settleActorBankInterestInTransaction(f.db,1,monday,300).applied,true);
    assert.deepEqual(calls,[[1,monday,300]]);
    f.db.exec("COMMIT");
    const committed=f.snapshot();
    assert.equal(settleBankInterest(f.db,99,monday,400),null);
    assert.throws(()=>settleBankInterest(f.db,1,"invalid",400),/日期格式/);
    assert.deepEqual(settleBankInterest(f.db,1,sunday,500),{ordinary:0,term:0,applied:false});
    assert.deepEqual(f.snapshot(),committed);
    assert.deepEqual(calls,[[1,monday,300],[1,sunday,500]]);
  }finally{f.db.close();}
});
test("M102 銀行每日結算：末次稅基保存失敗時完整回滾且不呼叫 actor hook",()=>{
  const f=fixture();try{
    f.seed();
    const before=f.snapshot(),calls=[];
    setBankActorDailyHook(f.db,(...args)=>calls.push(args));
    f.db.exec("CREATE TRIGGER m102_snapshot_fail BEFORE UPDATE ON bank_tax_state BEGIN SELECT RAISE(ABORT,'M102 late snapshot'); END;");
    assert.throws(()=>settleBankInterest(f.db,1,monday,400),/M102 late snapshot/);
    assert.deepEqual(f.snapshot(),before);assert.deepEqual(calls,[]);
    f.db.exec("DROP TRIGGER m102_snapshot_fail");
    const after=settleBankInterest(f.db,1,monday,500);
    assert.equal(after.tax.paid,59000);assert.equal(after.repayment.remainingPayments,1);
    assert.deepEqual(calls,[[1,monday,500]]);
    assert.equal(bankTaxOverview(f.db,1).assessmentBase,5856000);
  }finally{f.db.close();}
});
