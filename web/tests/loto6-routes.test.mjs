import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {decodeLegacyText} from "../src/engine.mjs";
import {initTownMapTable,storeTownMap} from "../src/town-storage.mjs";
import {initBankTables} from "../src/banking.mjs";
import {parseOriginalLoto6,initLoto6Tables,loto6Overview,buyLoto6Ticket,settleLoto6Draw} from "../src/arcade-loto6.mjs";
import {createLoto6Routes} from "../src/routes/loto6.mjs";
import {sendJson,HttpError} from "../src/http-json.mjs";

const original=name=>decodeLegacyText(readFileSync(new URL("../../"+name,import.meta.url)));
const loto6Source=parseOriginalLoto6(original("gamerand.cgi"),original("loto6.cgi"));
const T0=Date.parse("2026-11-21T21:59:59Z"),T6=T0+1000,nums=[1,2,3,4,5,6];
const reject=pattern=>e=>e instanceof HttpError&&e.status===400&&pattern.test(e.message);
function fixture(){
  const db=new DatabaseSync(":memory:");
  db.exec(["PRAGMA foreign_keys=ON;",
    "CREATE TABLE users(id INTEGER PRIMARY KEY);",
    "CREATE TABLE characters(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,town_id INTEGER NOT NULL,money INTEGER NOT NULL,bank INTEGER NOT NULL);",
    "INSERT INTO users(id) VALUES(1),(2);",
    "INSERT INTO characters VALUES(1,0,200000,10000),(2,1,200000,10000);"].join("\n"));
  initTownMapTable(db);
  const tiles=Array(192).fill("");tiles[0]="ゲーセン";
  storeTownMap(db,0,{tiles},"web-edited");
  initBankTables(db);initLoto6Tables(db);
  let now=T0,clocks=0,rolls=0;
  const samples=[],observed=[];
  const randomIndex=limit=>{assert.equal(limit,36);return rolls++%6;};
  const cash=id=>({...db.prepare("SELECT money,bank FROM characters WHERE user_id=?").get(id)});
  const count=table=>db.prepare("SELECT COUNT(*) n FROM "+table).get().n;
  const routes=createLoto6Routes({db,loto6Source,
    buyLoto6Ticket:(d,id,src,opts)=>buyLoto6Ticket(d,id,src,{...opts,randomIndex}),
    loto6Overview:(d,id,src,at,tz)=>{observed.push([id,at,tz]);return loto6Overview(d,id,src,at,tz);},
    settleLoto6Draw:(d,src,opts)=>settleLoto6Draw(d,src,{...opts,randomIndex}),
    gameNow:()=>{clocks++;return now;},GAME_TIMEZONE:"Asia/Taipei",snapshot:user=>{
      db.exec("BEGIN IMMEDIATE; COMMIT");
      const witness={actor:user.id,...cash(user.id),tickets:count("arcade_loto6_tickets"),draws:count("arcade_loto6_draws")};
      samples.push(witness);return {witness};
    },sendJson,HttpError});
  function call(handler,id,data){
    let status,body;
    routes[handler]({writeHead(code){status=code;},end(value){body=JSON.parse(value);}},{id},data);
    assert.equal(status,200);return body;
  }
  return {db,samples,observed,cash,clocks:()=>clocks,rolls:()=>rolls,setNow:v=>{now=v;},
    buy:(id,data)=>call("handleLoto6Buy",id,data),check:(id)=>call("handleLoto6Check",id)};
}
test("M96 六號樂透 HTTP：原選號、本人、扣現金與重送、快照在提交之後",()=>{
  const f=fixture();try{
    const input={numbers:nums,requestId:"m96_loto_manual",userId:2,now:1,timeZone:"UTC"};
    const first=f.buy(1,input);
    assert.equal(first.loto6TicketResult.boughtAt,T0);
    assert.equal(first.loto6TicketResult.randomSelected,false);
    assert.deepEqual(first.witness,{actor:1,money:197500,bank:10000,tickets:1,draws:0});
    const repeat=f.buy(1,{...input,random:null});
    assert.equal(repeat.loto6TicketResult.replayed,true);
    assert.deepEqual(repeat.witness,first.witness);
    assert.equal(f.rolls(),0);assert.equal(f.clocks(),2);
    assert.deepEqual(f.cash(2),{money:200000,bank:10000});
  }finally{f.db.close();}
});
test("M96 六號樂透 HTTP：原06時開獎、銀行入帳與重複檢查不再發放",()=>{
  const f=fixture();try{
    f.buy(1,{numbers:nums,requestId:"m96_loto_draw"});
    const early=f.check(1);
    assert.equal(early.loto6DrawResult.drawn,false);
    f.setNow(T6);
    const result=f.check(1);
    assert.equal(result.loto6DrawResult.reason,"06:00");
    assert.equal(result.loto6DrawResult.totalPrize,100000000);
    assert.deepEqual(result.witness,{actor:1,money:197500,bank:100010000,tickets:1,draws:1});
    assert.equal(f.check(1).loto6DrawResult.drawn,false);
    assert.deepEqual(f.samples.at(-1),result.witness);
    assert.deepEqual(f.observed,[[1,T0,"Asia/Taipei"],[1,T6,"Asia/Taipei"],[1,T6,"Asia/Taipei"]]);
    assert.equal(f.rolls(),6);assert.equal(f.clocks(),4);
  }finally{f.db.close();}
});
test("M96 六號樂透 HTTP：無建物、無效選號與同碼更換拒絕、不取快照",()=>{
  const f=fixture();try{
    assert.throws(()=>f.buy(2,{numbers:nums,requestId:"m96_loto_far"}),reject(/遊樂中心/));
    assert.throws(()=>f.check(2),reject(/遊樂中心/));
    assert.throws(()=>f.buy(1,{numbers:[1,1,2,3,4,5],requestId:"m96_loto_bad"}),reject(/格式/));
    f.buy(1,{random:true,requestId:"m96_loto_random"});
    const balance=f.cash(1);
    assert.throws(()=>f.buy(1,{numbers:nums,requestId:"m96_loto_random"}),reject(/不可更換/));
    assert.deepEqual(f.cash(1),balance);
    assert.equal(f.samples.length,1);assert.equal(f.rolls(),6);assert.equal(f.clocks(),5);
    assert.deepEqual(f.observed,[[2,T0,"Asia/Taipei"]]);
    f.db.exec("BEGIN IMMEDIATE; COMMIT");
  }finally{f.db.close();}
});
