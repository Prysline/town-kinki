import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {createCharacterData,maxBodyEnergy,maxBrainEnergy} from "../src/engine.mjs";
import {deriveCondition} from "../src/dining.mjs";
import {conditionWithIllness,healthStatus} from "../src/health.mjs";
import {initCharacterEvents,listCharacterEvents} from "../src/events.mjs";
import {projectSnapshotResidentHealth} from "../src/snapshot-resident-health.mjs";

const now=1700000000000;
const character=()=>createCharacterData("居民體況","other",now);
const deps=db=>({db,conditionWithIllness,deriveCondition,maxBodyEnergy,maxBrainEnergy,healthStatus,listCharacterEvents});

test("M66 居民健康投影：原體況、疾病覆蓋及工作經驗門檻，角色唯讀",()=>{
  const db=new DatabaseSync(":memory:");
  try{
    db.exec("CREATE TABLE users(id INTEGER PRIMARY KEY); INSERT INTO users VALUES(1)");
    initCharacterEvents(db);
    const fresh=character();
    for(const [index,key,experience] of [[50,"normal",5],[-10,"slightCold",-8],[-11,"cold",-14],[-21,"pneumonia",-20],[-41,"tuberculosis",null],[-101,"cancer",null]]){
      const p={...fresh,healthIndex:index,lastMealAt:0,lastHealthDay:"2023-11-14"};
      const before=structuredClone(p);
      const result=projectSnapshotResidentHealth(deps(db),{id:1},p,now);
      assert.deepEqual(Object.keys(result),["condition","health","healthEvents"]);
      assert.deepEqual(result.condition,conditionWithIllness(deriveCondition(p,maxBodyEnergy(p.stats),maxBrainEnergy(p.stats),now),p));
      assert.equal(result.condition.key,key);
      assert.equal(result.condition.baseExperience,experience);
      assert.deepEqual(result.health,healthStatus(p));
      assert.deepEqual(result.healthEvents,[]);
      assert.deepEqual(p,before);
    }
  }finally{db.close();}
});

test("M66 居民健康投影：真 SQLite 事件歷史本人隔離、倒序15筆、原效果與唯讀",()=>{
  const db=new DatabaseSync(":memory:");
  try{
    db.exec("PRAGMA foreign_keys=ON; CREATE TABLE users(id INTEGER PRIMARY KEY); INSERT INTO users VALUES(1),(2),(3)");
    initCharacterEvents(db);
    const insert=db.prepare("INSERT INTO character_events(user_id,day,event_key,original_id,old_health_index,new_health_index,created_at,description,effects_json) VALUES(?,?,?,?,?,?,?,?,?)");
    for(let i=1;i<=17;i++)insert.run(1,"2023-11-14","caughtCold",4,50,-15,now+i,"事件"+i,JSON.stringify({n:i}));
    insert.run(2,"2023-11-14","sleptUncovered",15,50,-8,now,"他人事件",'{"other":true}');
    const before=db.prepare("SELECT total_changes() AS n").get().n;
    const p=character(),d=deps(db);
    const a=projectSnapshotResidentHealth(d,{id:1},p,now);
    const b=projectSnapshotResidentHealth(d,{id:2},p,now);
    assert.deepEqual(a.healthEvents,listCharacterEvents(db,1));
    assert.deepEqual(a.healthEvents.map(e=>e.id),Array.from({length:15},(_,i)=>17-i));
    assert.deepEqual(a.healthEvents.map(e=>e.effects.n),Array.from({length:15},(_,i)=>17-i));
    assert.equal(a.healthEvents[0].description,"事件17");
    assert.deepEqual(b.healthEvents.map(e=>[e.originalId,e.effects]),[[15,{other:true}]]);
    assert.deepEqual(projectSnapshotResidentHealth(d,{id:3},p,now).healthEvents,[]);
    assert.equal(db.prepare("SELECT total_changes() AS n").get().n,before);
    assert.equal(db.prepare("SELECT count(*) AS n FROM character_events").get().n,18);
  }finally{db.close();}
});

test("M66 居民健康投影：原能量上限與查詢順序、無角色與例外不續查",()=>{
  const trace=[],db={},p={stats:{}},base={},overridden={},health={},events=[];
  const d={db,
    maxBodyEnergy:s=>{assert.equal(s,p.stats);trace.push("body");return 11;},
    maxBrainEnergy:s=>{assert.equal(s,p.stats);trace.push("brain");return 22;},
    deriveCondition:(...a)=>{assert.deepEqual(a,[p,11,22,now]);trace.push("condition");return base;},
    conditionWithIllness:(...a)=>{assert.deepEqual(a,[base,p]);trace.push("illness");return overridden;},
    healthStatus:c=>{assert.equal(c,p);trace.push("health");return health;},
    listCharacterEvents:(...a)=>{assert.deepEqual(a,[db,7]);trace.push("history");return events;}};
  assert.deepEqual(projectSnapshotResidentHealth(d,null,null,now),{condition:null,health:null,healthEvents:[]});
  assert.deepEqual(trace,[]);
  assert.deepEqual(projectSnapshotResidentHealth(d,{id:7},p,now),{condition:overridden,health,healthEvents:events});
  assert.deepEqual(trace,["body","brain","condition","illness","health","history"]);
  trace.length=0;
  const error=new Error("原疾病拒絕");
  assert.throws(()=>projectSnapshotResidentHealth({...d,healthStatus:()=>{throw error;}},{id:7},p,now),e=>e===error);
  assert.deepEqual(trace,["body","brain","condition","illness"]);
});
