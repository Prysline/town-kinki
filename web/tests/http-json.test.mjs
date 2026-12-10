import test from "node:test";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {HttpError,readBody} from "../src/http-json.mjs";

const limit=16*1024;
function request(type,...parts){
  return {headers:{"content-type":type},async *[Symbol.asyncIterator](){for(const part of parts)yield part;}};
}
const bodyAtSize=n=>'{"value":"'+"x".repeat(n-12)+'"}';
const rejects=(status,message)=>error=>error instanceof HttpError&&error.status===status&&error.message===message;

test("M74 共用 HTTP JSON：原串流 UTF-8、媒體型別前綴及精確 16 KiB 上限",async()=>{
  const utf=Buffer.from('{"value":"居民"}');
  const split=utf.indexOf(Buffer.from("居"))+1;
  assert.deepEqual(await readBody(request("application/json; charset=utf-8",utf.subarray(0,split),utf.subarray(split))),{value:"居民"});
  const exact=Buffer.from(bodyAtSize(limit));
  assert.equal(exact.length,limit);
  assert.equal((await readBody(request("application/json",exact.subarray(0,37),exact.subarray(37)))).value.length,limit-12);
  await assert.rejects(readBody(request("application/json",exact,Buffer.from(" "))),rejects(413,"資料超出長度限制"));
});

test("M74 共用 HTTP JSON：原 415、400 與非物件拒絕及共用錯誤身分",async()=>{
  for(const type of [undefined,"text/plain","Application/JSON"]){
    await assert.rejects(readBody(request(type,Buffer.from("{}"))),rejects(415,"只接受 JSON 請求"));
  }
  for(const bad of ["","{","{broken}"]){
    await assert.rejects(readBody(request("application/json",Buffer.from(bad))),rejects(400,"無效的 JSON 格式"));
  }
  for(const bad of ["null","[]","1","true",'"文字"']){
    await assert.rejects(readBody(request("application/json",Buffer.from(bad))),rejects(400,"請提供 JSON 物件"));
  }
  assert.deepEqual(await readBody(request("application/json",Buffer.from("{}"))),{});
});

test("M74 共用 HTTP JSON：正式 HTTP 入口保留 Origin 優先、錯誤與成功回應契約",{timeout:40000},async()=>{
  const directory=mkdtempSync(join(tmpdir(),"town-m74-http-"));
  const child=spawn(process.execPath,["src/server.mjs"],{
    cwd:fileURLToPath(new URL("..",import.meta.url)),
    env:{...process.env,HOST:"127.0.0.1",PORT:"0",GAME_MODE:"solo",DATA_DIR:directory}
  });
  let stdout="",stderr="",spawnError;
  child.stdout.on("data",part=>stdout+=part);
  child.stderr.on("data",part=>stderr+=part);
  child.on("error",error=>spawnError=error);
  try{
    let base;
    for(let i=0;i<120;i++){
      if(spawnError)throw spawnError;
      if(child.exitCode!==null||child.signalCode!==null)break;
      base=stdout.match(/^TOWN Web \[solo\] (http:\/\/127\.0\.0\.1:[1-9]\d*)\r?\n/m)?.[1];
      if(base)break;
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    assert.ok(base,"正式入口未啟動："+stdout+stderr);
    const post=async(body,headers,status,expected)=>{
      const res=await fetch(base+"/api/logout",{method:"POST",headers,body,signal:AbortSignal.timeout(10000)});
      assert.equal(res.status,status);
      assert.equal(res.headers.get("content-type"),"application/json; charset=utf-8");
      assert.equal(res.headers.get("cache-control"),"no-store");
      assert.equal(res.headers.get("x-content-type-options"),"nosniff");
      assert.deepEqual(await res.json(),expected);
    };
    const json={"Content-Type":"application/json"};
    await post("{",{"Content-Type":"text/plain",Origin:"https://invalid.example"},403,{error:"不允許跨來源操作"});
    await post("{}",{"Content-Type":"text/plain"},415,{error:"只接受 JSON 請求"});
    await post("{",json,400,{error:"無效的 JSON 格式"});
    await post("[]",json,400,{error:"請提供 JSON 物件"});
    await post(bodyAtSize(limit+1),json,413,{error:"資料超出長度限制"});
    await post(bodyAtSize(limit),{...json,Origin:base},200,{ok:true});
    const state=await fetch(base+"/api/state",{signal:AbortSignal.timeout(10000)});
    assert.equal(state.status,200);
    assert.equal((await state.json()).character,null);
  }finally{
    if(child.pid&&child.exitCode===null&&child.signalCode===null){
      const exited=once(child,"exit");
      child.kill();
      await exited;
    }
    rmSync(directory,{recursive:true,force:true});
  }
});
