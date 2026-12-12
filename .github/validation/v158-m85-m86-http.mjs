import test from "node:test";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {DatabaseSync} from "node:sqlite";
import {createHash,scryptSync} from "node:crypto";
const root=process.env.TOWN_TARGET_WEB;
assert.ok(root);
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function start(mode,dir){
  const child=spawn(process.execPath,["src/server.mjs"],{cwd:root,env:{...process.env,HOST:"127.0.0.1",PORT:"0",GAME_MODE:mode,DATA_DIR:dir}});
  let output="",errors="";
  child.stdout.on("data",x=>output+=x);child.stderr.on("data",x=>errors+=x);
  for(let i=0;i<120;i++){
    if(child.exitCode!==null)break;
    const url=output.match(/^TOWN Web \[(?:solo|multi)\] (http:\/\/127\.0\.0\.1:[1-9]\d*)\r?\n/m)?.[1];
    if(url)try{if((await fetch(url+"/api/state",{signal:AbortSignal.timeout(500)})).ok)return {child,url};}catch{}
    await pause(100);
  }
  child.kill();throw Error(output+errors);
}
async function stop(s){if(s&&s.child.exitCode===null&&s.child.signalCode===null){const p=once(s.child,"exit");s.child.kill();await p;}}
async function req(s,path,body,cookie){
  const r=await fetch(s.url+"/api/"+path,{method:body===undefined?"GET":"POST",headers:{...(body===undefined?{}:{"Content-Type":"application/json"}),...(cookie?{Cookie:cookie}:{})},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
  return {status:r.status,data:await r.json(),cookie:r.headers.get("set-cookie")?.split(";")[0]};
}
async function ok(s,path,body,cookie){const r=await req(s,path,body,cookie);assert.equal(r.status,200,path+" "+JSON.stringify(r.data));return r.data;}

async function http(s,path,{body,cookie,headers={},method}={}){
  const r=await fetch(s.url+"/api/"+path,{method:method??(body===undefined?"GET":"POST"),headers:{...(body===undefined?{}:{"Content-Type":"application/json"}),...(cookie?{Cookie:cookie}:{}),...headers},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
  return {status:r.status,data:await r.json(),cookie:r.headers.get("set-cookie"),cache:r.headers.get("cache-control"),nosniff:r.headers.get("x-content-type-options")};
}
function inspect(dir,mode,fn){
  const db=new DatabaseSync(join(dir,mode+".sqlite"),{readOnly:true});
  try{return fn(db);}finally{db.close();}
}
function snap(dir,mode){
  return inspect(dir,mode,db=>Object.fromEntries(["users","sessions","characters","town_maps"].map(t=>[t,db.prepare("SELECT * FROM "+t+" ORDER BY rowid").all()])));
}
const token=r=>r.cookie.split(";")[0];
test("V158 M85 public town preview: exact HTTP projection, four cities, privacy, invalid parameters, no writes",{timeout:120000},async()=>{
  const dir=mkdtempSync(join(tmpdir(),"town-v158-preview-"));let s;
  try{
    s=await start("multi",dir);
    const db=new DatabaseSync(join(dir,"multi.sqlite"));
    try{
      const {storeTownMap}=await import(pathToFileURL(join(root,"src/town-storage.mjs")).href);
      db.exec("DELETE FROM town_maps");
      for(const id of [0,1,3]){
        const tiles=Array(192).fill("");tiles[0]="競馬";tiles[1]="v158-private-unknown-"+id;tiles[2]="webhouse_98765";
        storeTownMap(db,id,{tiles,originalName:"private-town-"+id},"web-edited");
      }
    }finally{db.close();}
    const ar=await http(s,"register",{body:{username:"v158preview",password:"isolated-test-123"}});assert.equal(ar.status,200);
    const c=token(ar),before=snap(dir,"multi"),results=[];
    for(const id of [0,1,2,3]){
      const anon=await http(s,"town/preview?townId="+id),auth=await http(s,"town/preview?townId="+id,{cookie:c});
      assert.deepEqual(auth,anon);
      assert.equal(anon.status,200);assert.equal(anon.cache,"no-store");assert.equal(anon.nosniff,"nosniff");
      assert.deepEqual(Object.keys(anon.data).sort(),["map","towns"]);
      assert.equal(anon.data.towns.length,4);anon.data.towns.forEach((t,i)=>{assert.deepEqual(Object.keys(t).sort(),["id","name"]);assert.equal(t.id,i);});
      const m=anon.data.map;assert.deepEqual(Object.keys(m).sort(),["background","cells","configured","townId"]);assert.equal(m.townId,id);assert.equal(m.configured,id!==2);assert.equal(m.cells.length,192);
      m.cells.forEach((v,i)=>{assert.deepEqual(Object.keys(v).sort(),["category","column","image","index","label","row"]);assert.equal(v.index,i);assert.equal(v.row,Math.floor(i/16));assert.equal(v.column,i%16);});
      assert.doesNotMatch(JSON.stringify(anon.data),/private|webhouse_98765|v158preview/);
      if(id!==2){assert.equal(m.cells[1].category,"unknown");assert.equal(m.cells[1].label,"未識別的街區符號");assert.equal(m.cells[1].image,null);assert.equal(m.cells[2].category,"house");}
      else assert.ok(m.cells.every(v=>v.category==="empty"));
      results.push(anon.data);
    }
    assert.deepEqual((await http(s,"town/preview")).data,results[0]);
    assert.deepEqual((await http(s,"town/preview?townId=2&townId=3")).data,results[2]);
    for(const p of ["-1","4","01","1.1","foo","","%20","0%0A"]){const r=await http(s,"town/preview?townId="+p);assert.equal(r.status,400);assert.equal(r.data.error,"不存在的城鎮");}
    assert.deepEqual(snap(dir,"multi"),before);
    console.log("V158_PREVIEW "+JSON.stringify({cities:4,cells:768,unknownRedacted:true,anonymousEqualsAuthenticated:true,emptyTown:2,noWrites:true,invalid:8,bodyDigest:createHash("sha256").update(JSON.stringify(results)).digest("hex"),controlledMap:true,human:false}));
  }finally{await stop(s);rmSync(dir,{recursive:true,force:true});}
});
test("V158 M86 account real HTTP: source input contract, real hashes and cookie session isolation, restart, logout and solo",{timeout:120000},async()=>{
  const dir=mkdtempSync(join(tmpdir(),"town-v158-account-"));let s;
  try{
    s=await start("multi",dir);
    const empty=snap(dir,"multi");
    for(const username of ["a","__local_player__","a b","a".repeat(25),null]){const r=await http(s,"register",{body:{username,password:"password1"}});assert.equal(r.status,400);assert.equal(r.cookie,null);}
    assert.equal((await http(s,"register",{body:{username:"valid",password:"short"}})).status,400);
    assert.equal((await http(s,"register",{body:{username:"Alice",password:"password1"},headers:{Origin:"https://example.invalid"}})).status,403);
    assert.deepEqual(snap(dir,"multi"),empty);
    const ar=await http(s,"register",{body:{username:"Alice",password:"password1"}}),br=await http(s,"register",{body:{username:"乙居民",password:"password2"}});
    for(const [r,n] of [[ar,"Alice"],[br,"乙居民"]]){assert.equal(r.status,200);assert.deepEqual(r.data.user,{username:n});assert.equal(r.data.character,null);assert.equal(r.cache,"no-store");assert.match(r.cookie,/; Path=\/; HttpOnly; SameSite=Lax; Max-Age=604800/);}
    const a=token(ar),b=token(br);assert.notEqual(a,b);
    const registered=snap(dir,"multi");assert.equal(registered.users.length,2);assert.equal(registered.sessions.length,2);
    registered.users.forEach((u,i)=>{assert.match(u.password_salt,/^[0-9a-f]{32}$/);assert.equal(u.password_hash,scryptSync(i===0?"password1":"password2",u.password_salt,64).toString("hex"));});
    for(const c of [a,b]){const hash=createHash("sha256").update(c.split("=")[1]).digest("hex");assert.ok(registered.sessions.some(x=>x.token_hash===hash));}
    assert.equal((await http(s,"register",{body:{username:"alice",password:"password2"}})).status,409);
    for(const body of [{username:"Alice",password:"password2"},{username:"Alice",password:"short"},{username:"missing",password:"password1"},{username:null,password:"password1"}]){const r=await http(s,"login",{body});assert.equal(r.status,401);assert.equal(r.cookie,null);}
    assert.deepEqual(snap(dir,"multi"),registered);
    const lr=await http(s,"login",{body:{username:"Alice",password:"password1"}});assert.equal(lr.status,200);assert.deepEqual(lr.data.user,{username:"Alice"});const c=token(lr);assert.notEqual(a,c);
    assert.equal(snap(dir,"multi").sessions.length,3);
    await stop(s);s=null;s=await start("multi",dir);
    for(const [cookie,n] of [[a,"Alice"],[b,"乙居民"],[c,"Alice"]])assert.deepEqual((await http(s,"state",{cookie})).data.user,{username:n});
    const out=await http(s,"logout",{body:{},cookie:c});assert.equal(out.status,200);assert.deepEqual(out.data,{ok:true});assert.match(out.cookie,/Max-Age=0/);
    assert.equal((await http(s,"state",{cookie:c})).data.user,null);
    assert.deepEqual((await http(s,"state",{cookie:a})).data.user,{username:"Alice"});assert.deepEqual((await http(s,"state",{cookie:b})).data.user,{username:"乙居民"});
    assert.equal(snap(dir,"multi").sessions.length,2);
    await stop(s);s=null;s=await start("solo",dir);
    const solo=snap(dir,"solo");
    assert.equal((await http(s,"register",{body:{}})).status,404);
    assert.equal((await http(s,"login",{body:{}})).status,404);
    const so=await http(s,"logout",{body:{},cookie:"town_web_session=ignored"});assert.equal(so.status,200);assert.equal(so.cookie,null);assert.deepEqual(so.data,{ok:true});
    assert.deepEqual(snap(dir,"solo"),solo);
    console.log("V158_ACCOUNT "+JSON.stringify({accounts:2,realHTTP:true,realHashes:true,sessionIsolation:true,restart:true,invalidNoWrite:true,originRejected:true,soloContract:true,human:false}));
  }finally{await stop(s);rmSync(dir,{recursive:true,force:true});}
});
