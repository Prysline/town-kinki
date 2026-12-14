import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {projectSnapshotBank} from "../src/snapshot-bank-projection.mjs";
import {initBankTables,bankOverview,bankTaxOverview,bankLoanOverview,bankLedger,BANK_TRANSFER_LIMIT,NEW_MEMBER_DAYS,NEW_MEMBER_TRANSFER_LIMIT} from "../src/banking.mjs";

const keys=["bankAccount","bankTax","bankLoan","bankLedger","bankTransferRules"];
const names=["bankOverview","bankTaxOverview","bankLoanOverview","bankLedger"];
const depsFor=db=>({db,bankOverview,bankTaxOverview,bankLoanOverview,bankLedger,BANK_TRANSFER_LIMIT,NEW_MEMBER_DAYS,NEW_MEMBER_TRANSFER_LIMIT});
const expectedRules={maxAmount:BANK_TRANSFER_LIMIT,newMemberDays:NEW_MEMBER_DAYS,newMemberMaxExclusive:NEW_MEMBER_TRANSFER_LIMIT};
function fixture(){
  const db=new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE users(id INTEGER PRIMARY KEY,username TEXT); CREATE TABLE characters(user_id INTEGER PRIMARY KEY REFERENCES users(id),bank INTEGER NOT NULL,job_experience INTEGER NOT NULL,job_work_count INTEGER NOT NULL); INSERT INTO users VALUES(1,'owner'),(2,'other'); INSERT INTO characters VALUES(1,1000000,100,100),(2,50000,0,0);");
  initBankTables(db);
  db.exec("INSERT INTO bank_accounts VALUES(1,5000000,'2026-12-07'),(2,2000000,'2026-12-06'); INSERT INTO bank_tax_state VALUES(1,7000000,'2026-12-07'),(2,2200000,'2026-12-06'); INSERT INTO bank_loans VALUES(1,1000000,10000,12,24,3,'2026-12-07',1);");
  const tax=db.prepare("INSERT INTO bank_tax_assessments(user_id,tax_day,assessment_base,kpoint,rate_percent,gross,discount,due,paid,unpaid,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)");
  for(const [id,day,unpaid] of [[1,"2026-11-23",4503599627370497],[1,"2026-11-30",4503599627370496],[2,"2026-12-07",42]])tax.run(id,day,1000000,0,5,unpaid,0,unpaid,0,unpaid,1);
  const ledger=db.prepare("INSERT INTO bank_ledger(user_id,account_type,action,debit,credit,balance,created_at) VALUES(?,?,?,?,?,?,?)");
  for(let i=0;i<102;i++)ledger.run(1,i%2?"ordinary":"term","owner "+i,0,1,i,1000+i);
  ledger.run(2,"ordinary","other",0,1,50000,2000);
  return db;
}
test("M60 銀行主狀態投影：原欄序、真 SQLite 本人帳戶及跨期欠稅、貸款與帳簿",()=>{
  const db=fixture();
  try{
    const deps=depsFor(db),trace=[],job={salary:10000},updated={jobId:"worker"};
    for(const name of names){const fn=deps[name];deps[name]=(...args)=>{trace.push([name,...args]);return fn(...args);};}
    db.exec("BEGIN IMMEDIATE");
    const before=db.prepare("SELECT total_changes() AS n").get().n;
    const r=projectSnapshotBank(deps,{id:1},updated,job,"multi");
    assert.deepEqual(Object.keys(r),keys);
    assert.deepEqual(trace,[["bankOverview",db,1],["bankTaxOverview",db,1],["bankLoanOverview",db,1,job],["bankLedger",db,1]]);
    assert.deepEqual(r,{bankAccount:bankOverview(db,1),bankTax:bankTaxOverview(db,1),bankLoan:bankLoanOverview(db,1,job),bankLedger:bankLedger(db,1),bankTransferRules:expectedRules});
    assert.equal(r.bankTax.unpaidTotal,"9007199254740993");assert.equal(r.bankTax.unpaidPeriods,2);
    assert.equal(r.bankLoan.active,true);assert.equal(r.bankLoan.remainingPayments,12);
    assert.equal(r.bankLedger.length,100);assert.equal(r.bankLedger[0].action,"owner 101");assert.equal(r.bankLedger.at(-1).action,"owner 2");
    const other=projectSnapshotBank(deps,{id:2},updated,null,"solo");
    assert.equal(other.bankAccount.termBalance,2000000);assert.equal(other.bankTax.unpaidTotal,"42");
    assert.equal(other.bankLoan.active,false);assert.equal(other.bankLedger[0].action,"other");assert.equal(other.bankTransferRules,null);
    assert.equal(db.prepare("SELECT total_changes() AS n").get().n,before);assert.equal(db.isTransaction,true);db.exec("ROLLBACK");
  }finally{db.close();}
});
test("M60 銀行主狀態投影：無角色不查資料庫、未建銀行資料保留原讀取預設",()=>{
  const noRead=()=>{throw Error("must not read");};
  const deps={db:null,bankOverview:noRead,bankTaxOverview:noRead,bankLoanOverview:noRead,bankLedger:noRead,BANK_TRANSFER_LIMIT,NEW_MEMBER_DAYS,NEW_MEMBER_TRANSFER_LIMIT};
  for(const mode of ["solo","multi"]){
    const r=projectSnapshotBank(deps,null,null,null,mode);
    assert.deepEqual(Object.keys(r),keys);
    assert.deepEqual(r,{bankAccount:null,bankTax:null,bankLoan:null,bankLedger:[],bankTransferRules:null});
  }
  const db=fixture();
  try{
    db.exec("INSERT INTO users VALUES(3,'new'); INSERT INTO characters VALUES(3,0,0,0);");
    const r=projectSnapshotBank(depsFor(db),{id:3},{},null,"multi");
    assert.equal(r.bankAccount.termBalance,0);assert.equal(r.bankAccount.lastInterestDay,null);
    assert.deepEqual(r.bankTax,{assessmentBase:null,snapshotDay:null,unpaidTotal:"0",unpaidPeriods:0,lastAssessment:null});
    assert.equal(r.bankLoan.maxPrincipal,0);assert.deepEqual(r.bankLedger,[]);assert.deepEqual(r.bankTransferRules,expectedRules);
    for(const table of ["bank_accounts","bank_tax_state","bank_loans","bank_ledger"])assert.equal(db.prepare("SELECT count(*) AS n FROM "+table+" WHERE user_id=3").get().n,0);
  }finally{db.close();}
});
test("M60 銀行主狀態投影：讀取例外依原順序停止且不提交呼叫方交易",()=>{
  const db=fixture(),error=new Error("read failure");
  try{
    db.exec("BEGIN IMMEDIATE");db.exec("UPDATE characters SET bank=99 WHERE user_id=1");
    for(const stop of names){
      const deps=depsFor(db),trace=[];
      for(const name of names){const fn=deps[name];deps[name]=(...args)=>{trace.push(name);if(name===stop)throw error;return fn(...args);};}
      assert.throws(()=>projectSnapshotBank(deps,{id:1},{},null,"multi"),e=>e===error);
      assert.deepEqual(trace,names.slice(0,names.indexOf(stop)+1));
      assert.equal(db.isTransaction,true);assert.equal(db.prepare("SELECT bank FROM characters WHERE user_id=1").get().bank,99);
    }
    db.exec("ROLLBACK");assert.equal(db.prepare("SELECT bank FROM characters WHERE user_id=1").get().bank,1000000);
  }finally{db.close();}
});
