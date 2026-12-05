import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {createCharacterData} from "../src/engine.mjs";
import {createCharacterStore} from "../src/character-store.mjs";

// Isolated real SQLite fixture: current Web users/characters DDL and upgrade columns.
// The production schema and upgrades remain in server.mjs; existing HTTP upgrade tests run unchanged.
function fixture(){
  const db=new DatabaseSync(":memory:");
  db.exec(["PRAGMA foreign_keys=ON;","CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL COLLATE NOCASE, password_salt TEXT NOT NULL, password_hash TEXT NOT NULL, created_at INTEGER NOT NULL);",
    "CREATE TABLE IF NOT EXISTS characters (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL UNIQUE, gender TEXT NOT NULL, town_id INTEGER NOT NULL, money INTEGER NOT NULL, bank INTEGER NOT NULL, body_energy INTEGER NOT NULL, brain_energy INTEGER NOT NULL, recovered_at INTEGER NOT NULL, job_id TEXT, work_progress INTEGER NOT NULL, last_work_at INTEGER NOT NULL, work_count INTEGER NOT NULL, height INTEGER NOT NULL, bmi REAL NOT NULL, stats_json TEXT NOT NULL);"].join("\n"));
  for (const [column, definition] of [
  ["weight", "REAL NOT NULL DEFAULT 60"],
  ["job_experience", "INTEGER NOT NULL DEFAULT 0"],
  ["job_work_count", "INTEGER NOT NULL DEFAULT 0"],
  ["mastered_job", "TEXT"],
  ["last_school_day", "TEXT NOT NULL DEFAULT ''"],
  ["last_gym_at", "INTEGER NOT NULL DEFAULT 0"],
  ["classroom_ready_at", "INTEGER NOT NULL DEFAULT 0"],
  ["salary_payment", "TEXT NOT NULL DEFAULT 'cash'"],
  ["gym_ready_at", "INTEGER NOT NULL DEFAULT 0"],
  ["created_at", "INTEGER NOT NULL DEFAULT 0"],
  ["last_meal_at", "INTEGER NOT NULL DEFAULT 0"],
  ["health_index", "INTEGER NOT NULL DEFAULT 50"],
  ["last_health_day", "TEXT NOT NULL DEFAULT ''"],
  ["last_event_day", "TEXT NOT NULL DEFAULT ''"],
  ["kpoint", "INTEGER NOT NULL DEFAULT 0"]
]) {
    db.exec("ALTER TABLE characters ADD COLUMN "+column+" "+definition);
  }
  const insert=db.prepare("INSERT INTO users(id,username,password_salt,password_hash,created_at) VALUES(?,?,?,?,?)");
  for(const id of [1,2,3])insert.run(id,"user"+id,"fixture-salt","fixture-hash",100);
  return db;
}
const make=(name,now=123456)=>createCharacterData(name,"other",now);
const row=(db,id)=>db.prepare("SELECT * FROM characters WHERE user_id=?").get(id);

test("M50 角色儲存：建立讀回、原始預設、本人隔離與不可覆寫欄位",()=>{
  const db=fixture();
  try{
    const {getCharacter,saveCharacter,addCharacter}=createCharacterStore(db);
    assert.equal(getCharacter(1),null);
    const a=make("甲"),b=make("乙",234567);
    assert.equal(addCharacter(1,{...a,classroomReadyAt:99,salaryPayment:"bank",kpoint:88,lastMealAt:null,healthIndex:null,lastHealthDay:null,lastEventDay:null}),undefined);
    assert.equal(addCharacter(2,b),undefined);
    assert.deepEqual(getCharacter(1),{...a,kpoint:0});
    assert.deepEqual(getCharacter(2),{...b,kpoint:0});
    assert.equal(row(db,1).created_at,a.recoveredAt);
    const stale=getCharacter(1),second=getCharacter(2);
    db.prepare("UPDATE characters SET kpoint=? WHERE user_id=?").run(37,1);
    const changes={townId:2,money:54321,bank:222,bodyEnergy:10,brainEnergy:12,recoveredAt:345678,
      jobId:"legacy-3",workProgress:7,lastWorkAt:1000,workCount:8,height:170,bmi:23.2,
      stats:{...stale.stats,power:31},weight:67,jobExperience:9,jobWorkCount:10,masteredJob:"legacy-2",
      lastSchoolDay:"2026-12-01",lastGymAt:2000,gymReadyAt:3000,lastMealAt:4000,healthIndex:63,
      lastHealthDay:"2026-12-02",lastEventDay:"2026-12-03",classroomReadyAt:5000,salaryPayment:"bank"};
    assert.equal(saveCharacter(1,{...stale,...changes,name:"不可改名",gender:"male",kpoint:0,createdAt:999}),undefined);
    assert.deepEqual(getCharacter(1),{...stale,...changes,kpoint:37});
    assert.equal(row(db,1).stats_json,JSON.stringify(changes.stats));
    assert.equal(row(db,1).created_at,a.recoveredAt);
    assert.deepEqual(getCharacter(2),second);
    saveCharacter(1,{...getCharacter(1),lastMealAt:null,healthIndex:null,lastHealthDay:null,lastEventDay:null,classroomReadyAt:null,salaryPayment:null});
    assert.deepEqual(getCharacter(1),{...stale,...changes,kpoint:37,lastMealAt:0,healthIndex:50,lastHealthDay:"",lastEventDay:"",classroomReadyAt:0,salaryPayment:"cash"});
    assert.equal(saveCharacter(3,a),undefined);
    assert.equal(getCharacter(3),null);
  }finally{db.close();}
});

test("M50 角色儲存：保留唯一及外鍵拒絕、呼叫方交易提交與回滾",()=>{
  const db=fixture();
  try{
    const {getCharacter,saveCharacter,addCharacter}=createCharacterStore(db);
    const a=make("甲");
    addCharacter(1,a);
    const before=getCharacter(1);
    assert.throws(()=>addCharacter(1,make("重複帳號")),/UNIQUE constraint failed: characters.user_id/);
    assert.throws(()=>addCharacter(2,make("甲")),/UNIQUE constraint failed: characters.name/);
    assert.throws(()=>addCharacter(99,make("無帳號")),/FOREIGN KEY constraint failed/);
    assert.equal(getCharacter(2),null);
    assert.deepEqual(getCharacter(1),before);
    db.exec("BEGIN IMMEDIATE");
    saveCharacter(1,{...before,money:1});
    addCharacter(2,make("乙"));
    assert.equal(getCharacter(1).money,1);
    assert.equal(getCharacter(2).name,"乙");
    db.exec("ROLLBACK");
    assert.deepEqual(getCharacter(1),before);
    assert.equal(getCharacter(2),null);
    db.exec("BEGIN IMMEDIATE");
    saveCharacter(1,{...before,bank:123});
    addCharacter(2,make("乙"));
    db.exec("COMMIT");
    assert.equal(getCharacter(1).bank,123);
    assert.equal(getCharacter(2).name,"乙");
  }finally{db.close();}
});
