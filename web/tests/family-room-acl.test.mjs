import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {initFamilyTables} from "../src/social-family-store.mjs";
import {initRoomsTables,setRoomSlots,viewRoom,getRoomSlots,addRoomPost,deleteRoomPost} from "../src/rooms.mjs";
test("SC-02 primary spouse room configuration preserves real owner, actor and revocation",()=>{
 const db=new DatabaseSync(":memory:");
 try{
 db.exec("PRAGMA foreign_keys=ON; CREATE TABLE users(id INTEGER PRIMARY KEY); INSERT INTO users VALUES(1),(2),(3); CREATE TABLE characters(user_id INTEGER PRIMARY KEY,name TEXT,town_id INTEGER); INSERT INTO characters VALUES(1,'屋主',1),(2,'配偶',1),(3,'訪客',1); CREATE TABLE houses(id INTEGER PRIMARY KEY,owner_user_id INTEGER,town_id INTEGER,name TEXT,interior_rank INTEGER); INSERT INTO houses VALUES(1,1,1,'住宅',2),(2,1,1,'分店',2); CREATE TABLE enterprise_buildings(house_id INTEGER PRIMARY KEY); INSERT INTO enterprise_buildings VALUES(2);");
 initRoomsTables(db);initFamilyTables(db);
 db.exec("INSERT INTO family_relations(a_id,b_id,kind,memories_json,next_date) VALUES(1,2,'spouse','[100,100,100,100,100]',0); INSERT INTO family_spouses VALUES(1,1),(2,1);");
 const slots=[{type:"3",title:"家庭公告"},{type:"0",title:"留言"}];
 const v=viewRoom(db,2,1);assert.equal(v.owner,false);assert.equal(v.spouse,true);assert.equal(v.editableSlots.length,2);
 assert.throws(()=>setRoomSlots(db,3,1,slots),/只有屋主/);
 assert.throws(()=>setRoomSlots(db,2,2,slots),/只有屋主/);
 setRoomSlots(db,2,1,slots,1000);assert.equal(getRoomSlots(db,1)[0].title,"家庭公告");assert.equal(getRoomSlots(db,2)[0].title,"");
 assert.equal(viewRoom(db,3,1,0).canPost,false);assert.equal(viewRoom(db,2,1,0).canPost,true);
 const ownerPost=addRoomPost(db,1,1,0,"屋主本人",10000);
 const p=addRoomPost(db,2,1,0,"配偶本人",10000);
 assert.equal(viewRoom(db,2,1,0).posts[0].authorName,"配偶");
 assert.throws(()=>deleteRoomPost(db,2,1,ownerPost.postId),/權限/);
 assert.throws(()=>deleteRoomPost(db,1,1,p.postId),/權限/);
 db.exec("DELETE FROM family_relations WHERE id=1");
 assert.throws(()=>deleteRoomPost(db,2,1,p.postId),/權限/);
 assert.equal(viewRoom(db,2,1,0).editableSlots,null);assert.equal(viewRoom(db,2,1,0).canPost,false);
 assert.throws(()=>setRoomSlots(db,2,1,slots),/只有屋主/);
 }finally{db.close();}
});
