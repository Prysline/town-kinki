import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {createSessionIdentity} from "../src/session-identity.mjs";
import {createAccountRoutes} from "../src/routes/account.mjs";
import {HttpError,sendJson} from "../src/http-json.mjs";

const COOKIE="town_web_session";
const request=cookie=>({headers:cookie?{cookie}:{}});
const response=()=>({headers:{},calls:[],setHeader(k,v){this.headers[k]=v;},writeHead(s,h){this.calls.push([s,h]);},end(v){this.calls.push(JSON.parse(v));}});
function fixture(MODE){
  const db=new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL COLLATE NOCASE, password_salt TEXT NOT NULL, password_hash TEXT NOT NULL, created_at INTEGER NOT NULL); CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL);");
  const auth=createSessionIdentity({db,MODE,COOKIE,COOKIE_SECURE:true});
  const snapshots=[];
  const routes=createAccountRoutes({db,MODE,...auth,sendJson,HttpError,snapshot(user){
    // Controlled witness: real session insert must already exist before snapshot.
    const n=db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE user_id=?").get(user.id).n;
    snapshots.push([user.id,n]);
    return {user:{username:user.username}};
  }});
  return {db,auth,routes,snapshots};
}
const rejects=(fn,status,message)=>assert.throws(fn,e=>e instanceof HttpError&&e.status===status&&e.message===message);
const cookie=res=>res.headers["Set-Cookie"].split(";")[0];
const count=(db,table)=>db.prepare("SELECT COUNT(*) AS n FROM "+table).get().n;

test("M86 帳號 HTTP adapter：真 SQLite 註冊、登入、session 先於 snapshot、隔離及登出",()=>{
  const {db,auth,routes,snapshots}=fixture("multi");
  try{
    const a=response(),b=response(),again=response(),out=response();
    const before=Date.now();
    routes.handleRegister(a,{username:"甲居民",password:"password1"});
    routes.handleRegister(b,{username:"other",password:"password2"});
    assert.deepEqual(a.calls[1],{user:{username:"甲居民"}});
    assert.equal(a.calls[0][0],200);
    const rows=db.prepare("SELECT * FROM users ORDER BY id").all();
    assert.equal(rows.length,2);
    assert.ok(rows.every(r=>r.created_at>=before&&r.created_at<=Date.now()));
    assert.match(rows[0].password_salt,/^[0-9a-f]{32}$/);
    assert.equal(rows[0].password_hash,auth.passwordHash("password1",rows[0].password_salt));
    assert.notEqual(cookie(a),cookie(b));
    routes.handleLogin(again,{username:"甲居民",password:"password1"});
    assert.deepEqual(again.calls[1],a.calls[1]);
    assert.deepEqual(snapshots,[[rows[0].id,1],[rows[1].id,1],[rows[0].id,2]]);
    assert.equal(auth.getUser(request(cookie(a))).id,rows[0].id);
    assert.equal(auth.getUser(request(cookie(b))).id,rows[1].id);
    routes.handleLogout(request(cookie(again)),out);
    assert.deepEqual(out.calls[1],{ok:true});
    assert.equal(auth.getUser(request(cookie(again))),null);
    assert.equal(auth.getUser(request(cookie(a))).id,rows[0].id);
    assert.equal(auth.getUser(request(cookie(b))).id,rows[1].id);
    assert.match(out.headers["Set-Cookie"],/Max-Age=0; Secure$/);
    assert.equal(count(db,"users"),2);
  }finally{db.close();}
});

test("M86 帳號 HTTP adapter：原輸入拒絕、重複帳號及錯誤密碼不新增 session 或 snapshot",()=>{
  const {db,routes,snapshots}=fixture("multi");
  try{
    for(const username of ["a","__local_player__","a b","a".repeat(25),null]){
      const res=response();
      rejects(()=>routes.handleRegister(res,{username,password:"password1"}),400,"帳號須為 2 至 24 個字元；密碼須為 8 至 128 個字元");
      assert.deepEqual(res.calls,[]);
    }
    rejects(()=>routes.handleRegister(response(),{username:"valid",password:"short"}),400,"帳號須為 2 至 24 個字元；密碼須為 8 至 128 個字元");
    assert.equal(count(db,"users"),0);
    routes.handleRegister(response(),{username:"Alice",password:"password1"});
    rejects(()=>routes.handleRegister(response(),{username:"alice",password:"password2"}),409,"帳號已被使用");
    for(const data of [{username:"Alice",password:"password2"},{username:"Alice",password:"short"},{username:"missing",password:"password1"},{username:null,password:"password1"}]){
      const res=response();
      rejects(()=>routes.handleLogin(res,data),401,"帳號或密碼錯誤");
      assert.deepEqual(res.calls,[]);assert.deepEqual(res.headers,{});
    }
    assert.equal(count(db,"users"),1);assert.equal(count(db,"sessions"),1);
    assert.equal(snapshots.length,1);
  }finally{db.close();}
});

test("M86 帳號 HTTP adapter：單機原註冊登入拒絕與登出不清除 session 或建立玩家",()=>{
  const {db,routes,snapshots}=fixture("solo");
  try{
    rejects(()=>routes.handleRegister(response(),{}),404,"單機模式無需註冊");
    rejects(()=>routes.handleLogin(response(),{}),404,"單機模式無需登入");
    const out=response();
    routes.handleLogout(request("town_web_session=ignored"),out);
    assert.deepEqual(out.calls[1],{ok:true});assert.deepEqual(out.headers,{});
    assert.equal(count(db,"users"),0);assert.equal(count(db,"sessions"),0);
    assert.deepEqual(snapshots,[]);
  }finally{db.close();}
});
