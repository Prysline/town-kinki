import {recoverEnergy} from "../src/engine.mjs";
import {createCharacterMutator} from "../src/character-mutation.mjs";
import {createCharacterRoute} from "../src/routes/character.mjs";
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


class TestHttpError extends Error {
  constructor(status,message){super(message);this.status=status;}
}

test("M52 角色交易：原同步順序、能量情境、K點權威、回傳與同筆提交",()=>{
  const db=fixture();
  try{
    const store=createCharacterStore(db);
    store.addCharacter(1,make("甲"));store.addCharacter(2,make("乙"));
    store.saveCharacter(1,{...store.getCharacter(1),bodyEnergy:0,brainEnergy:0});
    const before=store.getCharacter(1),other=store.getCharacter(2),now=before.recoveredAt+600000,trace=[];
    db.exec("CREATE TABLE audit (value TEXT NOT NULL)");
    const mutate=createCharacterMutator({
      db:{exec(sql){trace.push(sql);db.exec(sql);}},
      getCharacter(id){trace.push("load:"+id);return store.getCharacter(id);},
      saveCharacter(id,ch){trace.push("save:"+id);return store.saveCharacter(id,ch);},
      recoverEnergy(ch,n,context){trace.push("recover:"+context);return recoverEnergy(ch,n,context);},
      gameNow(){trace.push("clock");return now;},HttpError:TestHttpError
    });
    let returned;
    const result=mutate(1,ch=>{
      trace.push("callback");
      assert.deepEqual(ch,recoverEnergy(before,now,"work"));
      db.prepare("UPDATE characters SET kpoint=41 WHERE user_id=1").run();
      db.prepare("INSERT INTO audit VALUES(?)").run("callback");
      returned={character:{...ch,money:ch.money-321},marker:"original result"};
      return returned;
    },(...args)=>{
      trace.push("afterSave");assert.deepEqual(args,[]);
      assert.deepEqual(store.getCharacter(1),{...returned.character,kpoint:41});
      db.prepare("INSERT INTO audit VALUES(?)").run("afterSave");
    },"work");
    assert.equal(result,returned);
    assert.deepEqual(trace,["BEGIN IMMEDIATE","load:1","clock","recover:work","callback","save:1","afterSave","COMMIT"]);
    assert.deepEqual(store.getCharacter(1),{...returned.character,kpoint:41});
    assert.deepEqual(store.getCharacter(2),other);
    assert.deepEqual(db.prepare("SELECT value FROM audit ORDER BY rowid").all().map(r=>r.value),["callback","afterSave"]);
    trace.length=0;const loaded=store.getCharacter(1);
    mutate(1,ch=>{assert.deepEqual(ch,recoverEnergy(loaded,now,"resident"));return {character:ch};});
    assert.deepEqual(trace,["BEGIN IMMEDIATE","load:1","clock","recover:resident","save:1","COMMIT"]);
  }finally{db.close();}
});

test("M52 角色交易：缺角色、回呼與保存與afterSave拒絕、回滾及既有交易所有權",()=>{
  const db=fixture();
  try{
    const store=createCharacterStore(db);
    store.addCharacter(1,make("甲"));
    const before=store.getCharacter(1),trace=[];
    db.exec("CREATE TABLE audit (value TEXT NOT NULL)");
    const mutate=createCharacterMutator({...store,db:{exec(sql){trace.push(sql);db.exec(sql);}},
      recoverEnergy,gameNow(){trace.push("clock");return 987654;},HttpError:TestHttpError});
    const callbackError=new Error("callback rejection"),afterError=new Error("afterSave rejection");
    const unchanged=()=>{
      assert.deepEqual(store.getCharacter(1),before);
      assert.equal(db.prepare("SELECT count(*) AS n FROM audit").get().n,0);
    };
    assert.throws(()=>mutate(2,()=>assert.fail("missing actor callback"),()=>assert.fail("missing actor afterSave")),
      {status:409,message:"請先建立角色"});
    assert.deepEqual(trace,["BEGIN IMMEDIATE","ROLLBACK"]);unchanged();
    trace.length=0;
    assert.throws(()=>mutate(1,ch=>{
      db.prepare("INSERT INTO audit VALUES('callback')").run();
      db.prepare("UPDATE characters SET kpoint=99 WHERE user_id=1").run();
      throw callbackError;
    },()=>assert.fail("rejected callback afterSave")),err=>err===callbackError);
    assert.deepEqual(trace,["BEGIN IMMEDIATE","clock","ROLLBACK"]);unchanged();
    trace.length=0;
    assert.throws(()=>mutate(1,ch=>{
      db.prepare("INSERT INTO audit VALUES('save')").run();return {character:{...ch,money:null}};
    },()=>assert.fail("failed save afterSave")),/NOT NULL constraint failed: characters.money/);
    assert.deepEqual(trace,["BEGIN IMMEDIATE","clock","ROLLBACK"]);unchanged();
    trace.length=0;
    assert.throws(()=>mutate(1,ch=>({character:{...ch,money:123}}),()=>{
      assert.equal(store.getCharacter(1).money,123);
      db.prepare("INSERT INTO audit VALUES('afterSave')").run();
      throw afterError;
    }),err=>err===afterError);
    assert.deepEqual(trace,["BEGIN IMMEDIATE","clock","ROLLBACK"]);unchanged();
    trace.length=0;
    db.exec("BEGIN IMMEDIATE");
    db.prepare("INSERT INTO audit VALUES('caller')").run();
    assert.throws(()=>mutate(1,()=>assert.fail("nested callback")),/within a transaction/);
    assert.deepEqual(trace,["BEGIN IMMEDIATE"]);
    assert.equal(db.prepare("SELECT value FROM audit").get().value,"caller");
    db.exec("ROLLBACK");unchanged();
    mutate(1,ch=>({character:{...ch,money:456}}));
    assert.equal(store.getCharacter(1).money,456);
  }finally{db.close();}
});

test("M52 建角介面：原驗證與拒絕順序、同一actor儲存、時鐘及snapshot回應",()=>{
  const db=fixture();
  try{
    const store=createCharacterStore(db),trace=[],now=234567,res={},user={id:1};
    const handler=createCharacterRoute({
      getCharacter(id){trace.push("load:"+id);return store.getCharacter(id);},
      addCharacter(id,c){trace.push("add:"+id);return store.addCharacter(id,c);},
      createCharacterData(...args){trace.push("create");return createCharacterData(...args);},
      gameNow(){trace.push("clock");return now;},
      snapshot(u){trace.push("snapshot:"+u.id);return {character:store.getCharacter(u.id)};},
      sendJson(r,status,value){assert.equal(r,res);trace.push("send:"+status);return value;},
      HttpError:TestHttpError
    });
    assert.throws(()=>handler(res,user,{name:"<bad>",gender:"other"}),{status:400,message:"角色名稱或性別不符合格式"});
    assert.throws(()=>handler(res,user,{name:"甲",gender:"bad"}),{status:400,message:"角色名稱或性別不符合格式"});
    assert.deepEqual(trace,[]);
    assert.throws(()=>handler(res,user,{name:"甲",gender:"other",stats:null}),{status:400,message:"請完整填寫初始能力值"});
    assert.deepEqual(trace,["load:1","clock","create"]);assert.equal(store.getCharacter(1),null);
    trace.length=0;
    const response=handler(res,user,{name:" 甲 ",gender:"other",userId:2});
    assert.deepEqual(response,{character:{...make("甲",now),kpoint:0}});
    assert.deepEqual(trace,["load:1","clock","create","add:1","snapshot:1","send:200"]);
    assert.equal(store.getCharacter(2),null);
    trace.length=0;
    assert.throws(()=>handler(res,user,{name:"乙",gender:"other",stats:null}),{status:409,message:"此帳號已有角色"});
    assert.deepEqual(trace,["load:1"]);
    trace.length=0;
    assert.throws(()=>handler(res,{id:2},{name:"甲",gender:"other"}),/UNIQUE constraint failed: characters.name/);
    assert.deepEqual(trace,["load:2","clock","create","add:2"]);
    assert.equal(store.getCharacter(2),null);
    assert.deepEqual(store.getCharacter(1),response.character);
  }finally{db.close();}
});
