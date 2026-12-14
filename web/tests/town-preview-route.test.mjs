import test from "node:test";
import assert from "node:assert/strict";
import {createTownPreviewRoute} from "../src/routes/town-preview.mjs";
import {HttpError,sendJson} from "../src/http-json.mjs";

function fixture() {
  const db={},calls=[],writes=[];
  const towns=Array.from({length:4},(_,id)=>({id,name:"城鎮"+id,private:"hidden"}));
  const cells=Array.from({length:192},(_,index)=>({
    index,row:Math.floor(index/16),column:index%16,
    label:index===1?"private-unknown-symbol":"空地",
    image:index===2?"bank.gif":null,category:index===1?"unknown":index===2?"bank":"empty",
    raw:"private-original",key:"private-key",houseId:44,ownerName:"private-owner"
  }));
  const map={configured:true,background:"keihansin.gif",cells,editable:true,palette:["private"],user:"private"};
  const res={writeHead(status,headers){writes.push([status,headers]);},end(value){writes.push(value);}};
  const handle=createTownPreviewRoute({db,TOWNS:towns,publicTownMap(...args){calls.push(args);return map;},sendJson,HttpError});
  return {db,calls,writes,towns,map,res,handle};
}
const url=query=>new URL("/api/town/preview"+query,"http://localhost");

test("M85 公開城鎮預覽：預設及四城使用同一唯讀地圖查詢與精確公開欄位",()=>{
  for(const [query,townId] of [["",0],["?townId=0",0],["?townId=1",1],["?townId=2",2],["?townId=3",3],["?townId=2&townId=3",2]]){
    const {db,calls,writes,towns,map,res,handle}=fixture();
    const before=structuredClone({towns,map});
    handle(url(query),res);
    assert.deepEqual(calls,[[db,townId,false]]);
    assert.deepEqual(writes[0],[200,{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}]);
    const value=JSON.parse(writes[1]);
    assert.deepEqual(value,{
      towns:towns.map(({id,name})=>({id,name})),
      map:{townId,configured:true,background:"keihansin.gif",cells:map.cells.map(({index,row,column,label,image,category})=>({
        index,row,column,label:index===1?"未識別的街區符號":label,image,category
      }))}
    });
    assert.equal(value.map.cells.length,192);
    assert.doesNotMatch(writes[1],/private|houseId|palette|editable/);
    assert.deepEqual({towns,map},before);
  }
});

test("M85 公開城鎮預覽：原無效參數拒絕且不讀取地圖或寫入回應",()=>{
  for(const value of ["-1","4","01","1.1","foo","%3Cscript%3E","","%20","0%0A"]){
    const {calls,writes,res,handle}=fixture();
    assert.throws(()=>handle(url("?townId="+value),res),error=>error instanceof HttpError&&error.status===400&&error.message==="不存在的城鎮");
    assert.deepEqual(calls,[]);assert.deepEqual(writes,[]);
  }
});

test("M85 公開城鎮預覽：空白地圖仍保持空白，查詢例外保留原 dispatcher 錯誤契約",()=>{
  const {db,towns,map,res,writes}=fixture();
  map.configured=false;
  map.cells=map.cells.map(({index,row,column})=>({index,row,column,label:"",image:null,category:"empty"}));
  createTownPreviewRoute({db,TOWNS:towns,publicTownMap:()=>map,sendJson,HttpError})(url(""),res);
  const value=JSON.parse(writes[1]);
  assert.equal(value.map.configured,false);
  assert.equal(value.map.cells.length,192);
  assert.ok(value.map.cells.every(cell=>cell.category==="empty"&&cell.image===null&&cell.label===""));
  const marker=new Error("query failed");
  const fail=createTownPreviewRoute({db,TOWNS:towns,publicTownMap:()=>{throw marker;},sendJson,HttpError});
  const before=writes.length;
  assert.throws(()=>fail(url(""),res),error=>error===marker);
  assert.equal(writes.length,before);
});
