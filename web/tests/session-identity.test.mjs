import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {createHash,scryptSync} from "node:crypto";
import {createSessionIdentity} from "../src/session-identity.mjs";

const COOKIE="town_web_session";
const hash=token=>createHash("sha256").update(token).digest("hex");
const req=cookie=>({headers:cookie===undefined?{}:{cookie}});
const response=()=>({headers:{},setHeader(name,value){this.headers[name]=value;}});
function fixture(){
  const db=new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL COLLATE NOCASE, password_salt TEXT NOT NULL, password_hash TEXT NOT NULL, created_at INTEGER NOT NULL); CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL);");
  return db;
}
function add(db,id,name){
  db.prepare("INSERT INTO users VALUES(?,?,?,?,?)").run(id,name,"salt","hash",1);
}
test("M55 共用身分：多人 Cookie、真實時間、雜湊、帳號隔離及登出",()=>{
  const db=fixture();
  try{
    add(db,1,"alice");add(db,2,"bob");
    const auth=createSessionIdentity({db,MODE:"multi",COOKIE,COOKIE_SECURE:true});
    assert.equal(auth.passwordHash("pass","salt"),scryptSync("pass","salt",64).toString("hex"));
    assert.equal(auth.getUser(req()),null);
    assert.equal(auth.getUser(req(COOKIE+"=bad")),null);
    const before=Date.now(),a=response(),b=response();
    auth.newSession(a,1);auth.newSession(b,2);
    const after=Date.now();
    const extract=res=>{const cookie=res.headers["Set-Cookie"];assert.match(cookie,/^town_web_session=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=604800; Secure$/);return cookie.split(";")[0].split("=")[1];};
    const ta=extract(a),tb=extract(b);
    assert.notEqual(ta,tb);
    const rows=db.prepare("SELECT * FROM sessions ORDER BY user_id").all();
    assert.deepEqual(rows.map(r=>[r.token_hash,r.user_id]),[[hash(ta),1],[hash(tb),2]]);
    assert.ok(rows.every(r=>r.expires_at>=before+7*86400000&&r.expires_at<=after+7*86400000));
    assert.equal(auth.getUser(req("irrelevant=1; "+COOKIE+" = "+ta)).id,1);
    assert.equal(auth.getUser(req(COOKIE+"="+tb)).id,2);
    db.prepare("UPDATE sessions SET expires_at=0 WHERE token_hash=?").run(hash(ta));
    assert.equal(auth.getUser(req(COOKIE+"="+ta)),null);
    assert.equal(auth.getUser(req(COOKIE+"="+tb)).id,2);
    const out=response();auth.clearSession(req(COOKIE+"="+ta),out);
    assert.equal(out.headers["Set-Cookie"],COOKIE+"=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure");
    assert.deepEqual(db.prepare("SELECT user_id FROM sessions").all().map(r=>r.user_id),[2]);
    auth.clearSession(req(COOKIE+"="+tb),response());
    assert.equal(auth.getUser(req(COOKIE+"="+tb)),null);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM users").get().n,2);
  }finally{db.close();}
});
test("M55 共用身分：單機唯一玩家、原始密碼雜湊、呼叫方交易及模式隔離",()=>{
  const db=fixture(),other=fixture();
  try{
    add(db,7,"remote");
    const auth=createSessionIdentity({db,MODE:"solo",COOKIE,COOKIE_SECURE:false});
    const before=Date.now();
    db.exec("BEGIN IMMEDIATE");
    const temporary=auth.getSoloUser();
    assert.equal(db.isTransaction,true);
    assert.equal(temporary.username,"__local_player__");
    db.exec("ROLLBACK");
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM users WHERE username='__local_player__'").get().n,0);
    const solo=auth.getUser(req(COOKIE+"="+ "a".repeat(43)));
    assert.equal(solo.username,"__local_player__");
    assert.match(solo.password_salt,/^[0-9a-f]{32}$/);
    assert.match(solo.password_hash,/^[0-9a-f]{128}$/);
    assert.ok(solo.created_at>=before&&solo.created_at<=Date.now());
    assert.deepEqual(auth.getSoloUser(),solo);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM users").get().n,2);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sessions").get().n,0);
    const multi=createSessionIdentity({db:other,MODE:"multi",COOKIE,COOKIE_SECURE:false});
    add(other,solo.id,"other");
    const res=response();multi.newSession(res,solo.id);
    assert.doesNotMatch(res.headers["Set-Cookie"],/; Secure$/);
    const token=res.headers["Set-Cookie"].split(";")[0];
    assert.equal(multi.getUser(req(token)).username,"other");
    assert.equal(auth.getUser(req(token)).username,"__local_player__");
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sessions").get().n,0);
  }finally{db.close();other.close();}
});
