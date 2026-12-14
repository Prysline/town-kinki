import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {createSoloDeleteRoute} from "../src/routes/solo-delete.mjs";
import {deleteSoloCharacter} from "../src/solo-character.mjs";
import {createSessionIdentity} from "../src/session-identity.mjs";
import {initTownMapTable,storeTownMap,readTownMap} from "../src/town-storage.mjs";
import {HttpError,sendJson} from "../src/http-json.mjs";

const response=()=>({calls:[],writeHead(s,h){this.calls.push([s,h]);},end(v){this.calls.push(JSON.parse(v));}});
const reject=(fn,status,message)=>assert.throws(fn,e=>e instanceof HttpError&&e.status===status&&e.message===message);
function fixture(MODE="solo",broken=false){
  const db=new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys=ON;CREATE TABLE users(id INTEGER PRIMARY KEY,username TEXT UNIQUE NOT NULL,password_salt TEXT NOT NULL,password_hash TEXT NOT NULL,created_at INTEGER NOT NULL);"+
    "CREATE TABLE characters(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,name TEXT NOT NULL);"+
    "CREATE TABLE houses(id INTEGER PRIMARY KEY,owner_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,town_id INTEGER,row_num INTEGER,column_num INTEGER,original_plot TEXT);"+
    "CREATE TABLE assets(id INTEGER PRIMARY KEY,user_id INTEGER REFERENCES users(id) ON DELETE CASCADE);"+
    "CREATE TABLE solo_clock(id INTEGER PRIMARY KEY,offset_ms INTEGER);"+
    "INSERT INTO users VALUES(1,'__local_player__','old-salt','old-hash',1),(2,'other','other-salt','other-hash',1);"+
    "INSERT INTO characters VALUES(1,'居民甲'),(2,'居民乙');INSERT INTO houses VALUES(9,1,0,0,0,'空地2');"+
    "INSERT INTO assets VALUES(1,1),(2,2);INSERT INTO solo_clock VALUES(1,300000);");
  initTownMapTable(db);
  const tiles=Array(192).fill("");tiles[0]=broken?"銀行":"webhouse_9=空地2";tiles[1]="銀行";
  storeTownMap(db,0,{tiles},"web-edited");
  const auth=createSessionIdentity({db,MODE,COOKIE:"town_web_session",COOKIE_SECURE:false});
  const calls=[];
  const handle=createSoloDeleteRoute({db,MODE,deleteSoloCharacter,
    getSoloUser(){calls.push(["new-user",db.isTransaction]);return auth.getSoloUser();},
    snapshot(u){calls.push(["snapshot",u.id,db.isTransaction]);return {mode:MODE,character:db.prepare("SELECT name FROM characters WHERE user_id=?").get(u.id)??null,gameTimeOffsetMs:db.prepare("SELECT offset_ms FROM solo_clock").get().offset_ms};},
    sendJson,HttpError});
  const rows=()=>Object.fromEntries(["users","characters","houses","assets","town_maps","solo_clock"].map(t=>[t,db.prepare("SELECT * FROM "+t+" ORDER BY 1").all()]));
  return {db,handle,calls,rows};
}
const user={id:1},data={confirm:true,characterName:"居民甲"};
test("M89 單機刪角 HTTP 邊界：原交易先提交、住宅還原、本人級聯與新本機身分",()=>{
  const {db,handle,calls,rows}=fixture();
  try{
    const before=rows(),res=response();
    handle(res,user,{...data,userId:2,username:"other"});
    assert.equal(res.calls[0][0],200);
    assert.deepEqual(res.calls[1],{mode:"solo",character:null,gameTimeOffsetMs:300000,deletion:{deletedCharacter:"居民甲",restoredHouses:1}});
    const after=rows(),fresh=after.users.find(u=>u.username==="__local_player__");
    assert.ok(fresh);assert.notEqual(fresh.password_salt,"old-salt");
    assert.deepEqual(calls,[["new-user",false],["snapshot",fresh.id,false]]);
    assert.deepEqual(after.users.filter(u=>u.username==="other"),before.users.filter(u=>u.username==="other"));
    assert.deepEqual(after.characters,before.characters.filter(c=>c.user_id===2));
    assert.deepEqual(after.assets,before.assets.filter(c=>c.user_id===2));
    assert.deepEqual(after.houses,[]);
    assert.equal(readTownMap(db,0).tiles[0],"空地2");assert.equal(readTownMap(db,0).tiles[1],"銀行");
    assert.deepEqual(after.solo_clock,before.solo_clock);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
  }finally{db.close();}
});
test("M89 單機刪角 HTTP 邊界：多人優先拒絕、嚴格確認及錯誤名稱不更新",()=>{
  for(const MODE of ["solo","multi"]){
    const {db,handle,calls,rows}=fixture(MODE);
    try{
      const before=rows(),res=response();
      if(MODE==="multi")reject(()=>handle(res,user,{}),403,"只有單人模式可以刪除角色");
      else{
        for(const confirm of [false,"true",1,undefined])reject(()=>handle(res,user,{...data,confirm}),400,"請先確認已瞭解角色資料將永久刪除");
        reject(()=>handle(res,user,{...data,characterName:"居民乙"}),400,"輸入的角色名稱不符，未刪除任何資料");
        reject(()=>handle(res,{id:2},{...data,characterName:"居民乙"}),400,"只允許清除單人模式的本機角色");
      }
      assert.deepEqual(rows(),before);assert.deepEqual(res.calls,[]);assert.deepEqual(calls,[]);
    }finally{db.close();}
  }
});
test("M89 單機刪角 HTTP 邊界：住宅不一致原交易回滾且不重新建立身分或快照",()=>{
  const {db,handle,calls,rows}=fixture("solo",true);
  try{
    const before=rows(),res=response();
    reject(()=>handle(res,user,data),400,"住宅和街區地圖不一致，已取消刪除以保護資料");
    assert.deepEqual(rows(),before);assert.deepEqual(calls,[]);assert.deepEqual(res.calls,[]);
    assert.equal(db.isTransaction,false);
  }finally{db.close();}
});
