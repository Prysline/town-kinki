import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync,writeFileSync,mkdtempSync,mkdirSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {execFileSync} from "node:child_process";
import {DatabaseSync} from "node:sqlite";
import {decodeLegacyText,STAT_KEYS,bodyMassIndex} from "../src/engine.mjs";
import {parseOriginalTreasure,initTreasureTables,openTreasure,TREASURE_SYMBOL} from "../src/arcade-treasure.mjs";
import {parseLegacyCouponCatalog} from "../src/coupon-catalog.mjs";
import {initCouponRedemptionTables,redeemEventCoupon} from "../src/coupon-redemption.mjs";
import {initTownMapTable,storeTownMap} from "../src/town-storage.mjs";
import {readLegacyMonoOrder} from "../src/legacy-mono-order.mjs";
const original=p=>decodeLegacyText(readFileSync(new URL("../../"+p,import.meta.url)));
const ini=original("town_ini.cgi"),lib=original("town_lib.pl"),maker=original("town_maker.cgi");
const treasureCGI=original("otakara.cgi"),couponCGI=original("coupon.cgi");
const segment=(s,a,b,from=0)=>{const i=s.indexOf(a,from),j=s.indexOf(b,i+a.length);assert.ok(i>=from&&j>i,a);return s.slice(i,j);};
const treasureAppend=segment(treasureCGI,"foreach (@my_item_list){","#自分の購入物ファイルのログ更新",treasureCGI.indexOf('$monokiroku_file="./member/$k_id/mono.cgi";',treasureCGI.indexOf("sub ")));
assert.ok(treasureAppend.includes("push (@new_myitem_list,$syo_temp)")&&treasureAppend.includes("$katta_syubetu eq $syo_syubetu"));
const couponAppend=segment(couponCGI,"sub coupon_do{","#ログ更新");
assert.ok(couponAppend.includes("push @new_myitem_hairetu,$syo_temp")&&couponAppend.includes("push (@new_myitem_hairetu,$syo_temp)")&&couponAppend.includes("print OUT @new_myitem_hairetu"));
const name="ポルシェ",NOW=Date.parse("2026-11-22T12:00:00Z");
const treasure=parseOriginalTreasure(original("gamerand.cgi"),treasureCGI,original("dat_dir/otakara.cgi"),ini);
const coupons=parseLegacyCouponCatalog(original("dat_dir/coupon.cgi"));
function setup(db){
 db.exec("PRAGMA foreign_keys=ON; CREATE TABLE users(id INTEGER PRIMARY KEY); CREATE TABLE characters(user_id INTEGER PRIMARY KEY REFERENCES users(id),town_id INTEGER NOT NULL,money INTEGER NOT NULL,bank INTEGER NOT NULL,stats_json TEXT NOT NULL,body_energy INTEGER NOT NULL,brain_energy INTEGER NOT NULL,recovered_at INTEGER NOT NULL,health_index INTEGER NOT NULL,weight REAL NOT NULL,height INTEGER NOT NULL,bmi REAL NOT NULL); INSERT INTO users VALUES(1),(2);");
 const ins=db.prepare("INSERT INTO characters VALUES(?,0,100000000,55555,?,100,100,?,0,60,165,?)");
 for(const id of [1,2])ins.run(id,JSON.stringify(Object.fromEntries(STAT_KEYS.map(k=>[k,20]))),NOW,bodyMassIndex(165,60));
 initTownMapTable(db);const tiles=Array(192).fill("");tiles[0]=TREASURE_SYMBOL;tiles[1]="クーポン";storeTownMap(db,0,{tiles},"web-edited");
 initTreasureTables(db);initCouponRedemptionTables(db);
 db.exec("CREATE TABLE character_coupons(user_id INTEGER PRIMARY KEY REFERENCES users(id),quantity INTEGER NOT NULL CHECK(quantity>=0)); INSERT INTO character_coupons VALUES(1,25),(2,25);");
}

for(const order of [["treasure","coupon"],["coupon","treasure"]]){
 test("V106 actual cross-origin append metadata "+order.join(" then "),()=>{
  const dir=mkdtempSync(join(tmpdir(),"v106-mono-")),file=join(dir,"game.sqlite");
  let db=new DatabaseSync(file);
  try{
   setup(db);
   assert.deepEqual(readLegacyMonoOrder(db,1),[]);
   assert.deepEqual(readLegacyMonoOrder(db,2),[]);
   const acquired=[];
   for(const [i,kind] of order.entries()){
    const now=NOW+i*1000;
    if(kind==="treasure"){
     const index=treasure.pools.special.findIndex(x=>x.name===name);
     assert.ok(index>=0&&index<treasure.pools.special.length-1);
     const r=openTreasure(db,1,treasure,{boxKey:"special",requestId:"v105_treasure_car",now,randomIndex:n=>{assert.equal(n,treasure.pools.special.length-1);return index;}});
     assert.equal(r.kind,"inventory");assert.equal(r.itemName,name);assert.equal(r.replayed,false);acquired.push(r.sourceLine);
    }else{
     const r=redeemEventCoupon(db,1,coupons,{sourceIndex:8,originalName:name,requestId:"v105_coupon_car",now});
     assert.equal(r.couponCost,25);assert.equal(r.replayed,false);acquired.push(r.sourceLine);
    }
   }

   const rows=db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=1 ORDER BY id").all();
   assert.equal(rows.length,2);
   assert.deepEqual(rows.map(r=>r.source_line),acquired);
   assert.ok(rows.every(r=>JSON.parse(r.raw_fields_json).length===33));
   const ids=rows.map(r=>r.id);
   assert.deepEqual(readLegacyMonoOrder(db,1),ids);
   assert.deepEqual(readLegacyMonoOrder(db,2),[]);
   const positions=()=>db.prepare("SELECT * FROM legacy_mono_order ORDER BY position,item_id").all();
   const before=positions();
   assert.deepEqual(before.map(r=>r.position),[1,2]);
   db.close();db=new DatabaseSync(file);db.exec("PRAGMA foreign_keys=ON");
   assert.deepEqual(readLegacyMonoOrder(db,1),ids);
   assert.deepEqual(positions(),before);
   db.exec("BEGIN IMMEDIATE");
   db.prepare("INSERT INTO legacy_inventory_items (user_id,original_id,source_line,category,original_name,effect,durability,durability_unit,purchased_at,last_used_at,raw_fields_json) VALUES(1,'__web_unverified__',8000000,'日用品','unknown','無',1,'回',?,0,'[]')").run(Math.floor(NOW/1000));
   assert.equal(readLegacyMonoOrder(db,1),null);
   assert.deepEqual(positions(),before);
   db.exec("ROLLBACK");
   assert.deepEqual(readLegacyMonoOrder(db,1),ids);
   assert.deepEqual(positions(),before);
   console.log("V106_MONO_APPEND "+JSON.stringify({order,acquired,ids,positions:before.map(r=>r.position),originalAppendSourceChecked:true,dbReopened:true,unknownFixtureRollback:true,controlledCouponBalance:true,controlledRng:true,originalItemWriteback:false,publicSale:false,human:false}));
  }finally{db.close();rmSync(dir,{recursive:true,force:true});}
 });
}
