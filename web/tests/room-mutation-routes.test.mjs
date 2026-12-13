import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {initHousingTables} from "../src/housing.mjs";
import {initRoomsTables,setRoomSlots,addRoomPost,deleteRoomPost,viewRoom,getRoomSlots} from "../src/rooms.mjs";
import {sendJson,HttpError} from "../src/http-json.mjs";
import {createRoomMutationRoutes} from "../src/routes/room-mutation.mjs";

const slots=[{type:"0",title:"留言"},{type:"3",title:"公告"}];
const reject=pattern=>error=>error instanceof HttpError&&error.status===400&&pattern.test(error.message);
function fixture(){
  const db=new DatabaseSync(":memory:");
  db.exec(["PRAGMA foreign_keys=ON;",
    "CREATE TABLE users(id INTEGER PRIMARY KEY,username TEXT);",
    "CREATE TABLE characters(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id),name TEXT,town_id INTEGER);",
    "INSERT INTO users(id,username) VALUES(1,'owner'),(2,'visitor'),(3,'far'),(4,'other');",
    "INSERT INTO characters(user_id,name,town_id) VALUES(1,'屋主',3),(2,'訪客',3),(3,'遠地居民',0),(4,'陌生人',3);"].join("\n"));
  initHousingTables(db);initRoomsTables(db);
  db.prepare("INSERT INTO houses(id,owner_user_id,town_id,row_num,column_num,name,image,interior_rank,purchase_price,original_plot,created_at) VALUES(1,1,3,0,0,'小木屋','house/kamakura.gif',2,6500000,'空地',100)").run();
  let now=10000,calls=0;
  const snapshots=[];
  const routes=createRoomMutationRoutes({db,setRoomSlots,addRoomPost,deleteRoomPost,gameNow:()=>{calls++;return now;},snapshot:user=>{
    db.exec("BEGIN IMMEDIATE; COMMIT");
    const value={actor:user.id,settings:getRoomSlots(db,1),posts:db.prepare("SELECT id,author_user_id,body,created_at FROM room_posts ORDER BY id").all().map(row=>({...row}))};
    snapshots.push(value);return {witness:value};
  },sendJson,HttpError});
  function request(handler,id,data){
    const responses=[];const res={writeHead(status,headers){responses.push([status,headers]);},end(body){responses.push(JSON.parse(body));}};
    routes[handler](res,{id},data);
    assert.deepEqual(responses[0],[200,{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}]);
    assert.equal(responses.length,2);return responses[1];
  }
  return {db,snapshots,calls:()=>calls,setNow:v=>{now=v;},
    config:(id,data)=>request("handleRoomConfig",id,data),post:(id,data)=>request("handleRoomPost",id,data),del:(id,data)=>request("handleRoomDelete",id,data)};
}
test("M94 房間 HTTP：本人設定真提交先於快照，跨帳及跨城拒絕",()=>{
  const f=fixture();try{
    const result=f.config(1,{houseId:1,slots,userId:2});
    assert.equal(result.witness.actor,1);
    assert.deepEqual(result.roomResult,{houseId:1,slots:slots.map(x=>({...x,url:""}))});
    assert.deepEqual(result.witness.settings.slice(0,2),result.roomResult.slots);
    assert.equal(f.db.prepare("SELECT updated_at FROM room_settings WHERE owner_user_id=1").get().updated_at,10000);
    assert.throws(()=>f.config(2,{houseId:1,slots,userId:1}),reject(/只有屋主/));
    assert.throws(()=>f.config(3,{houseId:1,slots}),reject(/城鎮/));
    assert.throws(()=>f.config(1,{houseId:1,slots:[]}),reject(/數量/));
    assert.equal(f.snapshots.length,1);assert.equal(f.calls(),4);
    assert.deepEqual(getRoomSlots(f.db,1),result.witness.settings);
  }finally{f.db.close();}
});
test("M94 房間 HTTP：訪客留言、原五秒間隔及屋主公告權限",()=>{
  const f=fixture();try{
    f.config(1,{houseId:1,slots});
    const first=f.post(2,{houseId:1,slotIndex:0,body:" 早安 ",userId:1});
    assert.equal(first.witness.actor,2);
    assert.deepEqual(first.witness.posts,[{id:first.roomResult.postId,author_user_id:2,body:"早安",created_at:10000}]);
    f.setNow(14999);
    assert.throws(()=>f.post(2,{houseId:1,slotIndex:0,body:"太早"}),reject(/五秒/));
    assert.throws(()=>f.post(2,{houseId:1,slotIndex:1,body:"越權"}),reject(/權限/));
    f.setNow(15000);
    f.post(2,{houseId:1,slotIndex:0,body:"再貼"});
    f.post(1,{houseId:1,slotIndex:1,body:"公告"});
    assert.deepEqual(viewRoom(f.db,2,1,0).posts.map(x=>x.body),["再貼","早安"]);
    assert.deepEqual(viewRoom(f.db,2,1,1).posts.map(x=>x.body),["公告"]);
    assert.equal(f.snapshots.length,4);assert.equal(f.calls(),6);
  }finally{f.db.close();}
});
test("M94 房間 HTTP：原刪文權限與回滾、刪除不取時鐘",()=>{
  const f=fixture();try{
    f.config(1,{houseId:1,slots});
    const post=f.post(2,{houseId:1,slotIndex:0,body:"訪客"});
    const id=post.roomResult.postId,n=f.calls();
    assert.throws(()=>f.del(4,{houseId:1,postId:id,userId:1}),reject(/權限/));
    assert.equal(f.snapshots.length,2);
    assert.equal(viewRoom(f.db,1,1,0).posts.length,1);
    const result=f.del(1,{houseId:1,postId:id});
    assert.deepEqual(result.roomResult,{postId:id,houseId:1});
    assert.deepEqual(result.witness.posts,[]);
    assert.throws(()=>f.del(2,{houseId:1,postId:id}),reject(/找不到留言/));
    assert.equal(f.calls(),n);assert.equal(f.snapshots.length,3);
    f.db.exec("BEGIN IMMEDIATE; COMMIT");
  }finally{f.db.close();}
});
