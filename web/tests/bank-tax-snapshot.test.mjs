import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {initBankTables,refreshBankTaxSnapshot,bankTaxOverview,settleBankInterest,bankLedger} from "../src/banking.mjs";

const day="2026-11-22";
function fixture(){
  const db=new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE users(id INTEGER PRIMARY KEY,username TEXT NOT NULL,created_at INTEGER NOT NULL DEFAULT 0); CREATE TABLE characters(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL UNIQUE REFERENCES users(id),name TEXT UNIQUE NOT NULL,money INTEGER NOT NULL,bank INTEGER NOT NULL,kpoint INTEGER NOT NULL DEFAULT 0,created_at INTEGER NOT NULL DEFAULT 0); INSERT INTO users(id,username) VALUES(1,'alice'),(2,'bob'); INSERT INTO characters(user_id,name,money,bank) VALUES(1,'甲',5000000,1000000),(2,'乙',100000,50000);");
  initBankTables(db);
  return db;
}
function loan(db,daily,remaining){
  db.prepare("INSERT INTO bank_loans(user_id,principal,daily_payment,remaining_payments,original_payments,missed_attempts,last_attempt_day,borrowed_at) VALUES(1,?,?,?,?,0,?,1000)").run(daily*remaining,daily,remaining,remaining,day);
}

test("M69 稅基保存：真 SQLite 現金普通定存減剩餘房貸、同日更新及本人隔離",()=>{
  const db=fixture();
  try{
    db.prepare("INSERT INTO bank_accounts(user_id,term_balance,last_interest_day) VALUES(1,2000000,?)").run(day);
    loan(db,100000,3);
    refreshBankTaxSnapshot(db,2,day);
    refreshBankTaxSnapshot(db,1,day);
    assert.equal(bankTaxOverview(db,1).assessmentBase,7700000);
    assert.equal(bankTaxOverview(db,2).assessmentBase,150000);
    assert.equal(bankTaxOverview(db,1).lastAssessment,null);
    assert.deepEqual(bankLedger(db,1),[]);
    db.prepare("UPDATE characters SET money=4000000 WHERE user_id=1").run();
    refreshBankTaxSnapshot(db,1,day);
    assert.equal(bankTaxOverview(db,1).assessmentBase,6700000);
    assert.equal(bankTaxOverview(db,2).assessmentBase,150000);
    db.prepare("UPDATE characters SET money=-1 WHERE user_id=1").run();
    const before=db.prepare("SELECT total_changes() AS n").get().n;
    refreshBankTaxSnapshot(db,1,"2026-11-21");
    assert.equal(db.prepare("SELECT total_changes() AS n").get().n,before);
    assert.equal(bankTaxOverview(db,1).snapshotDay,day);
    assert.equal(bankTaxOverview(db,1).assessmentBase,6700000);
  }finally{db.close();}
});

test("M69 稅基保存：原 Web 非負及安全整數防護、錯誤不覆蓋既有稅基",()=>{
  const db=fixture();
  try{
    refreshBankTaxSnapshot(db,1,day);
    const original=bankTaxOverview(db,1);
    db.prepare("UPDATE characters SET money=-1 WHERE user_id=1").run();
    assert.throws(()=>refreshBankTaxSnapshot(db,1,day),/資產快照含有不正確的金額/);
    assert.throws(()=>refreshBankTaxSnapshot(db,1,"invalid"),/銀行計息日期格式錯誤/);
    db.prepare("UPDATE characters SET money=?,bank=1 WHERE user_id=1").run(Number.MAX_SAFE_INTEGER);
    assert.throws(()=>refreshBankTaxSnapshot(db,1,day),/稅基資產超出安全範圍/);
    assert.throws(()=>refreshBankTaxSnapshot(db,99,day),/稅務角色不存在/);
    assert.deepEqual(bankTaxOverview(db,1),original);
    db.prepare("UPDATE characters SET money=0,bank=0 WHERE user_id=1").run();
    loan(db,100000,1);
    refreshBankTaxSnapshot(db,1,day);
    assert.equal(bankTaxOverview(db,1).assessmentBase,0);
    assert.equal(bankTaxOverview(db,1).lastAssessment,null);
  }finally{db.close();}
});

test("M69 稅基保存：沿用呼叫者交易回滾及星期一前次稅基與結算原序",()=>{
  const db=fixture();
  try{
    settleBankInterest(db,1,day,1000);
    db.exec("BEGIN IMMEDIATE");
    db.prepare("UPDATE characters SET money=6000000 WHERE user_id=1").run();
    refreshBankTaxSnapshot(db,1,day);
    assert.equal(bankTaxOverview(db,1).assessmentBase,7000000);
    db.exec("ROLLBACK");
    assert.equal(bankTaxOverview(db,1).assessmentBase,6000000);
    assert.equal(db.prepare("SELECT money FROM characters WHERE user_id=1").get().money,5000000);
    const monday=settleBankInterest(db,1,"2026-11-23",2000);
    assert.equal(monday.ordinary,5000);
    assert.equal(monday.tax.due,60000);
    assert.equal(monday.tax.paid,60000);
    assert.equal(bankTaxOverview(db,1).lastAssessment.assessmentBase,6000000);
    assert.equal(bankTaxOverview(db,1).assessmentBase,5945000);
    assert.deepEqual(bankLedger(db,1).map(x=>x.action),["每週納稅","普通存款利息"]);
    refreshBankTaxSnapshot(db,1,"2026-11-23");
    assert.equal(settleBankInterest(db,1,"2026-11-23",3000).applied,false);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM bank_tax_assessments").get().n,1);
  }finally{db.close();}
});
