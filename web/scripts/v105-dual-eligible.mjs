import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync,writeFileSync,mkdtempSync,mkdirSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {execFileSync} from "node:child_process";
import {DatabaseSync} from "node:sqlite";
import {decodeLegacyText,STAT_KEYS,bodyMassIndex} from "../src/engine.mjs";
import {parseOriginalTreasure,initTreasureTables,openTreasure,TREASURE_SYMBOL} from "../src/arcade-treasure.mjs";
import {parseLegacyRetailCatalog} from "../src/retail.mjs";
import {parseLegacyCouponCatalog} from "../src/coupon-catalog.mjs";
import {initCouponRedemptionTables,redeemEventCoupon} from "../src/coupon-redemption.mjs";
import {initTownMapTable,storeTownMap} from "../src/town-storage.mjs";
import {parseOriginalRoadTransport,initRoadTravelTables,roadOverview,beginRoadTrip,arriveRoadTrip} from "../src/road-travel.mjs";
const original=p=>decodeLegacyText(readFileSync(new URL("../../"+p,import.meta.url)));
const ini=original("town_ini.cgi"),lib=original("town_lib.pl"),maker=original("town_maker.cgi");
const treasureCGI=original("otakara.cgi"),couponCGI=original("coupon.cgi");
const segment=(s,a,b,from=0)=>{const i=s.indexOf(a,from),j=s.indexOf(b,i+a.length);assert.ok(i>=from&&j>i,a);return s.slice(i,j);};
const helpers=segment(lib,"sub syouhin_sprit{","#---------------ジムファイル分割");
const accidentAt=maker.indexOf('if ($in{\'ziko_flag\'} eq "on" && $in{\'ziko_idousyudan\'} ne "徒歩"){');
assert.ok(accidentAt>=0);
const scan=segment(maker,'$monokiroku_file="./member/$k_id/mono.cgi";',"if ($in{'maigo'} eq 'yes')",accidentAt);
assert.ok(scan.includes("@mycar_hairetu = <OUT>;")&&scan.includes("print OUT @new_mycar_hairetu;")&&scan.includes("$syo_taikyuu -- ;"));
const treasureAppend=segment(treasureCGI,"foreach (@my_item_list){","#自分の購入物ファイルのログ更新",treasureCGI.indexOf('$monokiroku_file="./member/$k_id/mono.cgi";',treasureCGI.indexOf("sub ")));
assert.ok(treasureAppend.includes("push (@new_myitem_list,$syo_temp)")&&treasureAppend.includes("$katta_syubetu eq $syo_syubetu"));
const couponAppend=segment(couponCGI,"sub coupon_do{","#ログ更新");
assert.ok(couponAppend.includes("push @new_myitem_hairetu,$syo_temp")&&couponAppend.includes("push (@new_myitem_hairetu,$syo_temp)")&&couponAppend.includes("print OUT @new_myitem_hairetu"));
const name="ポルシェ",NOW=Date.parse("2026-11-22T12:00:00Z");
const treasure=parseOriginalTreasure(original("gamerand.cgi"),treasureCGI,original("dat_dir/otakara.cgi"),ini);
const coupons=parseLegacyCouponCatalog(original("dat_dir/coupon.cgi"));
const rules=parseOriginalRoadTransport(ini,lib,maker,treasure,parseLegacyRetailCatalog(original("dat_dir/syouhin.cgi")),coupons);
function setup(db){
 db.exec("PRAGMA foreign_keys=ON; CREATE TABLE users(id INTEGER PRIMARY KEY); CREATE TABLE characters(user_id INTEGER PRIMARY KEY REFERENCES users(id),town_id INTEGER NOT NULL,money INTEGER NOT NULL,bank INTEGER NOT NULL,stats_json TEXT NOT NULL,body_energy INTEGER NOT NULL,brain_energy INTEGER NOT NULL,recovered_at INTEGER NOT NULL,health_index INTEGER NOT NULL,weight REAL NOT NULL,height INTEGER NOT NULL,bmi REAL NOT NULL); INSERT INTO users VALUES(1),(2);");
 const ins=db.prepare("INSERT INTO characters VALUES(?,0,100000000,55555,?,100,100,?,0,60,165,?)");
 for(const id of [1,2])ins.run(id,JSON.stringify(Object.fromEntries(STAT_KEYS.map(k=>[k,20]))),NOW,bodyMassIndex(165,60));
 initTownMapTable(db);const tiles=Array(192).fill("");tiles[0]=TREASURE_SYMBOL;tiles[1]="クーポン";storeTownMap(db,0,{tiles},"web-edited");
 initTreasureTables(db);initCouponRedemptionTables(db);initRoadTravelTables(db);
 db.exec("CREATE TABLE character_coupons(user_id INTEGER PRIMARY KEY REFERENCES users(id),quantity INTEGER NOT NULL CHECK(quantity>=0)); INSERT INTO character_coupons VALUES(1,25),(2,25);");
}
const state=db=>Object.fromEntries([
 ["held","SELECT * FROM legacy_inventory_items ORDER BY user_id,id"],["usage","SELECT * FROM legacy_item_usage ORDER BY user_id,source_line"],
 ["characters","SELECT * FROM characters ORDER BY user_id"],["coupons","SELECT * FROM character_coupons ORDER BY user_id"],
 ["treasure","SELECT * FROM arcade_treasure_rounds ORDER BY id"],["redemption","SELECT * FROM coupon_redemptions ORDER BY id"],
 ["trips","SELECT * FROM arcade_road_trips ORDER BY id"]
].map(([k,sql])=>[k,db.prepare(sql).all()]));
function originalAccident(dir,rows){
 const d=join(dir,"member","1");mkdirSync(d,{recursive:true});const file=join(d,"mono.cgi");
 writeFileSync(file,rows.map(f=>f.join("<>")+"<>\n").join(""),"utf8");
 const perl=[helpers,'sub lock {} sub error { die join(" ",@_); } $k_id=1; $in{"ziko_idousyudan"}="ポルシェ";',scan].join("\n");
 execFileSync("perl",["-e",perl],{cwd:dir,encoding:"utf8"});
 return readFileSync(file,"utf8").trimEnd().split(/\r?\n/).map(s=>s.split("<>").slice(0,33));
}
for(const order of [["treasure","coupon"],["coupon","treasure"]]){
 test("V105 actual two eligible Porsche sources "+order.join(" then "),()=>{
  const dir=mkdtempSync(join(tmpdir(),"v105-road-")),file=join(dir,"game.sqlite");let db=new DatabaseSync(file);
  try{
   setup(db);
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
   const at=NOW+2000,before=state(db),rows=before.held.filter(r=>r.user_id===1);
   assert.equal(rows.length,2);assert.deepEqual(rows.map(r=>r.source_line),acquired);
   assert.equal(before.treasure.length,1);assert.equal(before.redemption.length,1);assert.equal(before.coupons[0].quantity,0);
   assert.equal(before.characters[0].money,100000000-500000);
   const choices=roadOverview(db,1,rules,at).choices.filter(x=>x.name===name);
   assert.equal(choices.length,2);assert.deepEqual(choices.map(x=>x.sourceLine),acquired);
   assert.deepEqual(choices.map(x=>x.origin),order);
   assert.ok(choices.every(x=>x.remaining>1&&x.seconds===3&&x.category!=="ギフト"));
   const raw=rows.map(r=>JSON.parse(r.raw_fields_json));assert.ok(raw.every(f=>f.length===33));
   assert.notEqual(raw[0][0],raw[1][0]);
   const actualPerl=originalAccident(dir,raw);
   const expected=raw.map((r,i)=>{const f=[...r];if(i===0)f[21]=String(Number(f[21])-1);f[29]=f[29].replaceAll("<","&lt;").replaceAll(">","&gt;");return f;});
   assert.deepEqual(actualPerl,expected);
   const draws=[],opts={toTownId:1,vehicleSourceLine:acquired[1],requestId:"v105_explicit_second",now:at,
     randomIndex:n=>{draws.push(["accident",n]);assert.equal(n,10);return 0;},
     lostRandomIndex:n=>{draws.push(["lost",n]);assert.equal(n,5);return 4;},
     rerouteRandomIndex:()=>{throw new Error("no reroute");}};
   const trip=beginRoadTrip(db,1,rules,opts);
   assert.equal(trip.vehicleSourceLine,acquired[1]);assert.equal(trip.seconds,3);assert.deepEqual(draws,[["lost",5],["accident",10]]);
   const after=state(db);
   assert.deepEqual(after.held,before.held);assert.equal(after.usage.length,1);
   assert.equal(after.usage[0].source_line,acquired[1]);assert.equal(after.usage[0].remaining,choices[1].remaining-1);
   assert.deepEqual(after.treasure,before.treasure);assert.deepEqual(after.redemption,before.redemption);assert.deepEqual(after.coupons,before.coupons);
   assert.throws(()=>beginRoadTrip(db,1,rules,{...opts,vehicleSourceLine:acquired[0]}),/不可更換/);assert.deepEqual(state(db),after);
   assert.equal(beginRoadTrip(db,1,rules,opts).replayed,true);assert.deepEqual(state(db),after);
   db.close();db=new DatabaseSync(file);db.exec("PRAGMA foreign_keys=ON");assert.deepEqual(state(db),after);
   const done=arriveRoadTrip(db,1,{tripId:trip.id,now:trip.arrivalAt});assert.equal(done.accident,true);assert.equal(done.durabilityAfter,choices[1].remaining-1);
   assert.equal(done.toTownId,1);const arrived=state(db);assert.equal(arrived.characters[0].town_id,1);assert.equal(arrived.characters[1].town_id,0);
   assert.equal(arriveRoadTrip(db,1,{tripId:trip.id,now:trip.arrivalAt}).replayed,true);assert.deepEqual(state(db),arrived);
   assert.deepEqual(draws,[["lost",5],["accident",10]]);
   console.log("V105_DUAL_ELIGIBLE "+JSON.stringify({order,acquired,rawCategories:raw.map(f=>f[0]),originalBefore:raw.map(f=>Number(f[21])),originalAfter:actualPerl.map(f=>Number(f[21])),webSelected:acquired[1],webDebited:after.usage[0].source_line,webAfter:choices.map((c,i)=>c.remaining-(i===1?1:0)),sourceDifference:true,originalAppendReconstruction:true,originalFileScan:true,lockStub:true,controlledCouponBalance:true,controlledRng:true,dbReopened:true,human:false,http:false}));
  }finally{db.close();rmSync(dir,{recursive:true,force:true});}
 });
}
