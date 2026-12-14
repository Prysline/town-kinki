// V independent SQLite seam validation; not a runtime/HTTP integration test.
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync,mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {DatabaseSync} from "node:sqlite";
import {STAT_KEYS,decodeLegacyText} from "../src/engine.mjs";
import {initBankTables,settleBankInterest,settleBankInterestInTransaction} from "../src/banking.mjs";
import {initEnterpriseTables,settleEnterpriseIncomeInTransaction} from "../src/enterprise-store.mjs";
const sunday="2026-11-29", monday="2026-11-30";
const sun=Date.parse(sunday+"T12:00:00Z"),mon=Date.parse(monday+"T12:00:00Z");
const jobs=[{originalName:"V操作",salary:4000},{originalName:"V股份",salary:8000}];
function open(path){const db=new DatabaseSync(path);db.exec("PRAGMA foreign_keys=ON");return db;}
function setup(db){
 // Controlled minimal schema, matching enterprise/bank seam columns.
 db.exec("CREATE TABLE users(id INTEGER PRIMARY KEY);CREATE TABLE characters(user_id INTEGER PRIMARY KEY REFERENCES users(id),name TEXT,town_id INTEGER,money INTEGER,bank INTEGER,kpoint INTEGER,stats_json TEXT);CREATE TABLE houses(id INTEGER PRIMARY KEY);");
 for(const id of [1,2,3]){db.prepare("INSERT INTO users VALUES(?)").run(id);db.prepare("INSERT INTO characters VALUES(?,?,3,2000000,1000000,0,?)").run(id,"V"+id,JSON.stringify(Object.fromEntries(STAT_KEYS.map(k=>[k,20]))));}
 initBankTables(db);initEnterpriseTables(db);
 const add=db.prepare("INSERT INTO enterprise_employees VALUES(1,?,0,?)");
 add.run("operation",JSON.stringify({job:"V操作",score:0}));add.run("corporation",JSON.stringify({job:"V股份",score:0}));
 for(const id of [1,2,3]){db.prepare("INSERT INTO enterprise_officers VALUES(1,?,?)").run(id,sun);settleBankInterest(db,id,sunday,sun);}
}
function bank(db,id){return db.prepare("SELECT bank FROM characters WHERE user_id=?").get(id).bank;}
function taxState(db,id){return {...db.prepare("SELECT assessment_base,snapshot_day FROM bank_tax_state WHERE user_id=?").get(id)};}
function tax(db,id){return db.prepare("SELECT assessment_base,paid,unpaid FROM bank_tax_assessments WHERE user_id=? AND tax_day=?").get(id,monday);}
function dump(db){return Object.fromEntries(["characters","bank_accounts","bank_tax_state","bank_tax_assessments","bank_ledger","enterprise_income_days","enterprise_employees","enterprise_officers"].map(t=>[t,db.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()]));}
function daily(db){
 db.exec("BEGIN IMMEDIATE");
 try{const b=settleBankInterestInTransaction(db,1,monday,mon);
 const e=settleEnterpriseIncomeInTransaction(db,jobs,1,monday,mon);
 db.exec("COMMIT");return {b,e};}catch(err){db.exec("ROLLBACK");throw err;}
}
test("V11 independent enterprise payout: Monday old tax base, settled recipient, atomic bank settlement and reopen",()=>{
 const dir=mkdtempSync(join(tmpdir(),"v11-enterprise-")),file=join(dir,"test.sqlite");let db=open(file);
 try{
 setup(db);
 for(const id of [1,2,3])assert.deepEqual(taxState(db,id),{assessment_base:3000000,snapshot_day:sunday});
 settleBankInterest(db,3,monday,mon);
 assert.equal(bank(db,3),975000);
 const before=dump(db);
 // Reject final recipient ledger AFTER earlier owner and officer writes.
 db.exec("CREATE TRIGGER v11_fault BEFORE INSERT ON bank_ledger WHEN NEW.user_id=3 AND NEW.action='役員公司收入' BEGIN SELECT RAISE(ABORT,'v11 recipient ledger fault'); END;");
 assert.throws(()=>daily(db),/v11 recipient ledger fault/);
 assert.deepEqual(dump(db),before,"all bank settlement and enterprise credits roll back together");
 db.exec("DROP TRIGGER v11_fault");
 const {b,e}=daily(db);
 assert.equal(b.tax.paid,30000);assert.equal(e.operating,10000);assert.equal(e.corporate,20000);assert.equal(e.ownerTotal,30000);
 assert.deepEqual(e.officers.map(x=>x.userId),[2,3]);assert.deepEqual(e.officers.map(x=>x.amount),[20000,20000]);
 assert.equal(bank(db,1),1005000);assert.equal(bank(db,2),1020000);assert.equal(bank(db,3),995000);
 assert.deepEqual(taxState(db,1),{assessment_base:3005000,snapshot_day:monday});
 assert.deepEqual(taxState(db,2),{assessment_base:3000000,snapshot_day:sunday});
 assert.deepEqual(taxState(db,3),{assessment_base:2995000,snapshot_day:monday});
 assert.equal(tax(db,2),undefined);
 const saved=dump(db);db.close();db=open(file);
 const repeat=daily(db);assert.equal(repeat.b.applied,false);assert.equal(repeat.e.replayed,true);assert.deepEqual(dump(db),saved);
 const later=settleBankInterest(db,2,monday,mon+1000);
 assert.equal(later.tax.paid,30000);assert.equal(later.ordinary,5100);assert.equal(bank(db,2),995100);
 assert.deepEqual({...tax(db,2)},{assessment_base:3000000,paid:30000,unpaid:0});
 assert.equal(db.prepare("SELECT COUNT(*) n FROM bank_tax_assessments").get().n,3);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM enterprise_income_days").get().n,1);
 assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
 console.log("V11_ENTERPRISE_TAX "+JSON.stringify({owner:bank(db,1),lateOfficer:bank(db,2),earlyOfficer:bank(db,3),taxes:3,oldBase:3000000,rollback:true,reopen:true,replay:true,controlled:true,http:false,human:false}));
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
