import test from "node:test";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {HttpError} from "../src/http-json.mjs";
import {createStaticFileSender} from "../src/http-static.mjs";

const policy="default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: https:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
function capture(){
  const calls=[];
  return {calls,writeHead(status,headers){calls.push([status,headers]);},end(bytes){calls.push(bytes);}};
}
function fixture(run){
  const root=mkdtempSync(join(tmpdir(),"town-m84-static-"));
  try{
    const staticRoot=join(root,"public"),legacyRoot=join(root,"img"),sibling=join(root,"public-other");
    for(const dir of [staticRoot,legacyRoot,sibling])mkdirSync(dir);
    run({staticRoot,legacyRoot,sibling,safeFile:createStaticFileSender(staticRoot)});
  }finally{rmSync(root,{recursive:true,force:true});}
}

test("M84 靜態 HTTP：原八種 MIME、實際檔案位元、安全標頭與根目錄快取契約",()=>{
  fixture(({staticRoot,legacyRoot,safeFile})=>{
    const entries=[
      ["HTML","text/html; charset=utf-8",true],["js","text/javascript; charset=utf-8",true],
      ["css","text/css; charset=utf-8",true],["gif","image/gif",false],
      ["png","image/png",false],["jpg","image/jpeg",false],["jpeg","image/jpeg",false],
      ["webp","image/webp",false]
    ];
    const bytes=Buffer.from([0,1,127,128,255]);
    for(const [ext,type,noStore] of entries){
      const name="居民."+ext;
      for(const [dir,prefix,cache] of [[staticRoot,"/static/",noStore],[legacyRoot,"/legacy-assets/",false]]){
        writeFileSync(join(dir,name),bytes);
        const res=capture();
        safeFile(res,dir,prefix+encodeURIComponent(name),prefix);
        assert.deepEqual(res.calls,[[200,{"Content-Type":type,"X-Content-Type-Options":"nosniff",
          ...(cache?{"Cache-Control":"no-store"}:{}),"Content-Security-Policy":policy}],bytes]);
      }
    }
  });
});

test("M84 靜態 HTTP：原解碼錯誤、越界／相鄰根目錄／不存在／副檔名拒絕及同 HttpError",()=>{
  fixture(({staticRoot,sibling,safeFile})=>{
    writeFileSync(join(sibling,"private.png"),"outside");
    writeFileSync(join(staticRoot,"private.txt"),"unsupported");
    for(const [path,status,message] of [
      ["/static/%E0%A4%A",400,"無效的檔案路徑"],
      ["/static/%2e%2e%2fpublic-other%2fprivate.png",404,"找不到檔案"],
      ["/static/",404,"找不到檔案"],
      ["/static/missing.png",404,"找不到檔案"],
      ["/static/private.txt",404,"找不到檔案"]
    ]){
      const res=capture();
      assert.throws(()=>safeFile(res,staticRoot,path,"/static/"),
        error=>error instanceof HttpError&&error.status===status&&error.message===message);
      assert.deepEqual(res.calls,[]);
    }
  });
});

test("M84 靜態 HTTP：真伺服器首頁、原始 JS/CSS、舊圖像、GET 分派與 JSON 錯誤", {timeout:40000},async()=>{
  const directory=mkdtempSync(join(tmpdir(),"town-m84-http-"));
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
    for(const [path,file,type,cache] of [
      ["/","../public/index.html","text/html; charset=utf-8","no-store"],
      ["/static/index.html","../public/index.html","text/html; charset=utf-8","no-store"],
      ["/static/app.js","../public/app.js","text/javascript; charset=utf-8","no-store"],
      ["/static/style.css","../public/style.css","text/css; charset=utf-8","no-store"],
      ["/static/modules/station-view.js","../public/modules/station-view.js","text/javascript; charset=utf-8","no-store"],
      ["/legacy-assets/button/item.png","../../img/button/item.png","image/png",null],
      ["/legacy-assets/house/kamakura.gif","../../img/house/kamakura.gif","image/gif",null]
    ]){
      const res=await fetch(base+path,{signal:AbortSignal.timeout(10000)});
      assert.equal(res.status,200,path);
      assert.equal(res.headers.get("content-type"),type,path);
      assert.equal(res.headers.get("cache-control"),cache,path);
      assert.equal(res.headers.get("x-content-type-options"),"nosniff",path);
      assert.equal(res.headers.get("content-security-policy"),policy,path);
      assert.deepEqual(Buffer.from(await res.arrayBuffer()),readFileSync(new URL(file,import.meta.url)),path);
    }
    for(const [path,status,message,method] of [
      ["/static/%E0%A4%A",400,"無效的檔案路徑","GET"],
      ["/static/%2e%2e%2f..%2fimg%2fbutton%2fitem.png",404,"找不到檔案","GET"],
      ["/legacy-assets/missing.png",404,"找不到檔案","GET"],
      ["/static/app.js",404,"找不到指定的功能","POST"]
    ]){
      const res=await fetch(base+path,{method,signal:AbortSignal.timeout(10000),
        ...(method==="POST"?{headers:{"Content-Type":"application/json"},body:"{}"}:{})});
      assert.equal(res.status,status,path);
      assert.equal(res.headers.get("content-type"),"application/json; charset=utf-8");
      assert.equal(res.headers.get("cache-control"),"no-store");
      assert.deepEqual(await res.json(),{error:message},path);
    }
    const state=await fetch(base+"/api/state",{signal:AbortSignal.timeout(10000)});
    assert.equal(state.status,200);
    assert.equal((await state.json()).character,null);
  }finally{
    if(child.pid&&child.exitCode===null&&child.signalCode===null){
      const exited=once(child,"exit");child.kill();await exited;
    }
    rmSync(directory,{recursive:true,force:true});
  }
});
