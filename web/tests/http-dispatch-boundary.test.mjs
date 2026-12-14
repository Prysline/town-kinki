import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {HttpError,readBody} from "../src/http-json.mjs";
import {assertPostRequest,sendDispatchError} from "../src/http-dispatch-boundary.mjs";

const rejects=(status,message)=>e=>e instanceof HttpError&&e.status===status&&e.message===message;
const headers={"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"};
const response=()=>({calls:[],writeHead(s,h){this.calls.push([s,h]);},end(v){this.calls.push(JSON.parse(v));}});
const reply=(error,status,message)=>{
  const res=response();
  sendDispatchError(res,error);
  assert.deepEqual(res.calls,[[status,headers],{error:message}]);
};
const req=(origin,host="example.test:8080")=>({method:"POST",headers:{origin,host,"content-type":"application/json"},async *[Symbol.asyncIterator](){yield Buffer.from('{"value":"居民"}');}});

test("M90 HTTP 分派邊界：原 method／Origin 判定順序及原 host 契約",async()=>{
  for(const method of ["GET","PUT","DELETE","OPTIONS","post"]){
    const bad={method,get headers(){assert.fail("非POST不應讀取Origin");}};
    assert.throws(()=>assertPostRequest(bad),rejects(404,"找不到指定的功能"));
  }
  for(const origin of [undefined,"","http://example.test:8080","https://example.test:8080","https://EXAMPLE.test:8080/path"]){
    const request=req(origin);
    assert.equal(assertPostRequest(request),undefined);
    assert.deepEqual(await readBody(request),{value:"居民"});
  }
  for(const origin of ["null","{","https://evil.test:8080","http://example.test:8081","http://example.test"]){
    const request=req(origin);
    request.headers["content-type"]="text/plain";
    request[Symbol.asyncIterator]=function(){assert.fail("拒絕Origin不可讀body");};
    assert.throws(()=>assertPostRequest(request),rejects(403,"不允許跨來源操作"));
  }
  assert.throws(()=>assertPostRequest(req("https://example.test:8080","EXAMPLE.test:8080")),rejects(403,"不允許跨來源操作"));
});
test("M90 HTTP 分派邊界：真 SQLite 錯誤優先、HttpError 原狀態及 JSON 標頭",()=>{
  const db=new DatabaseSync(":memory:");
  try{
    db.exec("CREATE TABLE names(name TEXT UNIQUE);INSERT INTO names VALUES('alice')");
    let unique;
    try{db.exec("INSERT INTO names VALUES('alice')");}catch(error){unique=error;}
    assert.ok(unique);assert.match(unique.message,/UNIQUE constraint failed/);
    reply(unique,409,"資料已存在，請更換名稱");
    let sqlite;
    try{db.exec("SELECT * FROM no_table");}catch(error){sqlite=error;}
    assert.ok(sqlite);assert.match(sqlite.code,/^ERR_SQLITE/);
    reply(sqlite,409,"資料已存在，請更換名稱");
    reply(new HttpError(418,"UNIQUE constraint failed: name"),409,"資料已存在，請更換名稱");
    for(const [status,message] of [[400,"無效的 JSON 格式"],[401,"請先登入"],[403,"不允許跨來源操作"],[404,"找不到指定的功能"],[409,"精通"],[413,"資料超出長度限制"],[415,"只接受 JSON 請求"]])reply(new HttpError(status,message),status,message);
  }finally{db.close();}
});
test("M90 HTTP 分派邊界：原遊戲錯誤字面與未知錯誤記錄及遮蔽",t=>{
  const log=t.mock.method(console,"error",()=>{});
  try{
    for(const message of ["請先選擇職業","身體或頭腦能量不足","還需要等待10秒","現金不足","持有限制","技能精通"])reply(new Error(message),400,message);
    assert.equal(log.mock.callCount(),0);
    const error=new Error("private diagnostic");
    reply(error,500,"伺服器發生錯誤");
    assert.equal(log.mock.callCount(),1);
    assert.deepEqual(log.mock.calls[0].arguments,[error]);
  }finally{log.mock.restore();}
});
