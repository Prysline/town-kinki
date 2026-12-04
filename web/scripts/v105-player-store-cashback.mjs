import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync,mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {execFileSync} from "node:child_process";
import {STAT_KEYS,decodeLegacyText} from "../src/engine.mjs";
import {initHousingTables} from "../src/housing.mjs";
import {initRoomsTables,setRoomSlots} from "../src/rooms.mjs";
import {initBankTables} from "../src/banking.mjs";
import {initInventoryTables} from "../src/inventory.mjs";
import {initLegacyItemUseTables,useLegacyItem} from "../src/legacy-item-use.mjs";
import {parseWholesaleCatalog,initWholesaleTables} from "../src/wholesale.mjs";
import {initPlayerStoreTables,buyPlayerStore} from "../src/player-store.mjs";

const source=readFileSync(new URL("../../command.pl",import.meta.url),"utf8");
const start=source.indexOf("sub buy_syouhin {");
const cbStart=source.indexOf('if ($return_my_town eq "$in{\'town_no\'}"',start);
const cbEnd=source.indexOf("\n\t$katta_syouhin_tmp",cbStart);
const begin=source.indexOf('if ($syo_taikyuu_tani eq "日"){',source.indexOf("$motteru_flag =0;",start));
const end=source.indexOf("\n\t\t\t}\n\n\t\t\t$motteru_flag",begin);
assert.ok(start>=0&&cbStart>start&&cbEnd>cbStart&&begin>cbEnd&&end>begin);
const cb=source.slice(cbStart,cbEnd),block=source.slice(begin,end);
assert.ok(cb.includes("$cashback_kingaku = int ($katta_nedan / 10)")&&block.includes("$tanka = 0;")&&block.includes("$katta_nedan - $cashback_kingaku"));
function oracle(c){
  const perl='use utf8; use JSON::PP; BEGIN { *CORE::GLOBAL::time=sub(){1000000}; } sub error { die "V105_LIMIT"; } local $/; my $c=decode_json(<STDIN>); ($syo_taikyuu_tani,$syo_taikyuu,$katta_taikyuu,$in{"kosuu"},$katta_nedan,$tanka)=@{$c}{qw(unit oldDurability added quantity paid oldPrice)}; $return_my_town="3"; $in{"town_no"}="3"; $k_id="2"; $in{"ori_ie_id"}="1"; $in{"yakub"}="out"; $cashback_kingaku=0; '+cb+' $syo_kounyuubi=time-$c->{elapsed}*86400; $item_kosuuseigen=5; $nokotteru_taikyuu=0; eval { '+block+' }; if($@){die $@ unless $@ =~ /V105_LIMIT/; print encode_json({allowed=>0});} else {print encode_json({allowed=>1,next=>0+$syo_taikyuu,tanka=>0+$tanka,cashback=>0+$cashback_kingaku});}';
  return JSON.parse(execFileSync("perl",["-e",perl],{input:JSON.stringify(c),encoding:"utf8"}));
}
const catalog=parseWholesaleCatalog(decodeLegacyText(readFileSync(new URL("../../dat_dir/syouhin.cgi",import.meta.url))));
const at0=Date.parse("2026-11-20T14:30:00Z");
function setup(db,item){
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE users(id INTEGER PRIMARY KEY); CREATE TABLE characters(user_id INTEGER PRIMARY KEY REFERENCES users(id),name TEXT NOT NULL UNIQUE,town_id INTEGER NOT NULL,money INTEGER NOT NULL,bank INTEGER NOT NULL,stats_json TEXT,body_energy INTEGER,brain_energy INTEGER,recovered_at INTEGER,health_index INTEGER,weight REAL,height INTEGER,bmi REAL,last_meal_at INTEGER); INSERT INTO users VALUES(1),(2),(3); INSERT INTO characters(user_id,name,town_id,money,bank) VALUES(1,'seller',3,1000000,1000000),(2,'buyer',3,1000000,1000000),(3,'other',3,1000000,1000000);");
  db.prepare("UPDATE characters SET stats_json=?,body_energy=25,brain_energy=35,recovered_at=?,health_index=50,weight=60,height=165,bmi=22,last_meal_at=0").run(JSON.stringify(Object.fromEntries(STAT_KEYS.map(k=>[k,20]))),at0);
  initHousingTables(db);initRoomsTables(db);initBankTables(db);initInventoryTables(db);initLegacyItemUseTables(db);initWholesaleTables(db);initPlayerStoreTables(db);
  db.exec("INSERT INTO houses(id,owner_user_id,town_id,row_num,column_num,name,image,interior_rank,purchase_price,original_plot,created_at) VALUES(1,1,3,0,0,'seller home','house/kamakura.gif',3,6500000,'空地',1),(2,2,3,0,1,'buyer home','house/kamakura.gif',3,6500000,'空地',1);");
  setRoomSlots(db,1,1,[{type:"1",title:"shop",url:""}],at0);
  db.prepare("INSERT INTO player_shops(house_id,owner_user_id,category,title,created_at) VALUES(1,1,?,'shop',?)").run(item.category,at0);
  const fields=[...item.fields];fields[24]="15";
  db.prepare("INSERT INTO player_shop_stock(house_id,sku,category,name,unit_price,quantity,raw_fields_json,updated_at,sale_price) VALUES(1,?,?,?,?,?,?,?,?)").run(item.sku,item.category,item.name,item.basePrice,15,JSON.stringify(fields),at0,item.basePrice*2+1);
}
const state=db=>Object.fromEntries([
 ["held","SELECT * FROM legacy_inventory_items ORDER BY user_id,id"],
 ["usage","SELECT * FROM legacy_item_usage ORDER BY user_id,source_line"],
 ["assets","SELECT user_id,money,bank FROM characters ORDER BY user_id"],
 ["sales","SELECT * FROM player_shop_sales ORDER BY id"],
 ["stock","SELECT * FROM player_shop_stock ORDER BY house_id,sku"],
 ["ledger","SELECT * FROM bank_ledger ORDER BY id"]
].map(([k,sql])=>[k,db.prepare(sql).all()]));
for(const s of [
 {name:"無駄知識を覚える本",unit:"日",first:3,second:2,elapsed:3,reject:1},
 {name:"油取り紙",unit:"回",first:2,second:1,elapsed:0,reject:4}
]){
 test("V105 player store cashback "+s.unit+" actual purchase and reopen",()=>{
  const item=catalog.find(x=>x.name===s.name);
  assert.ok(item&&item.fields[22]===s.unit&&item.durability===5);
  const dir=mkdtempSync(join(tmpdir(),"v105-store-")),file=join(dir,"game.sqlite");
  let db=new DatabaseSync(file);
  try{
   setup(db,item);
   const original=state(db),price=item.basePrice*2+1;
   const opts={houseId:1,sku:item.sku,quantity:s.first,payment:"cash",now:at0,requestId:"v105_first_store"};
   const a=buyPlayerStore(db,2,opts);
   assert.equal(a.paid,price*s.first);assert.equal(a.cashback,Math.floor(a.paid/10));
   const first=state(db),old=first.held[0],fields=JSON.parse(old.raw_fields_json);
   assert.equal(first.held.length,1);assert.equal(old.user_id,2);assert.equal(old.durability,s.first*5);
   assert.equal(fields.length,33);assert.equal(Number(fields[31]),Math.floor((a.paid-a.cashback)/old.durability));
   assert.equal(first.assets[0].bank,original.assets[0].bank+a.paid);
   assert.equal(first.assets[1].money,original.assets[1].money-a.paid+a.cashback);
   let now=at0+s.elapsed*86400000,oldDurability=old.durability;
   if(s.unit==="回"){
    now=at0+60001;
    assert.equal(useLegacyItem(db,2,a.sourceLine,"v105_store_actual_use",now).replayed,false);
    const usage=state(db).usage[0];assert.equal(usage.remaining,old.durability-1);
    oldDurability=usage.remaining;now++;
   }
   const before=state(db);
   const input={unit:s.unit,oldDurability,elapsed:s.elapsed,added:s.second*5,quantity:s.second,paid:price*s.second,oldPrice:Number(fields[31])};
   const expected=oracle(input);assert.equal(expected.allowed,1);
   const nextOpts={...opts,quantity:s.second,now,requestId:"v105_second_store"};
   const b=buyPlayerStore(db,2,nextOpts);
   assert.equal(b.merged,true);assert.equal(b.sourceLine,a.sourceLine);assert.equal(b.paid,input.paid);
   assert.equal(b.cashback,expected.cashback);assert.ok(b.cashback>0);
   const after=state(db),actual=after.held[0];
   assert.equal(after.held.length,1);assert.equal(actual.id,old.id);assert.equal(actual.user_id,2);assert.equal(actual.durability,expected.next);
   const expectedFields=[...fields];expectedFields[21]=String(expected.next);expectedFields[31]=String(expected.tanka);
   if(s.unit==="日")expectedFields[30]=String(Math.floor(now/1000));
   assert.deepEqual(JSON.parse(actual.raw_fields_json),expectedFields);
   assert.equal(after.assets[0].bank,before.assets[0].bank+b.paid);
   assert.equal(after.assets[0].money,before.assets[0].money);
   assert.equal(after.assets[1].money,before.assets[1].money-b.paid+b.cashback);
   assert.equal(after.assets[1].bank,before.assets[1].bank);
   assert.deepEqual(after.assets[2],before.assets[2]);
   assert.equal(after.stock[0].quantity,before.stock[0].quantity-s.second);
   assert.equal(Number(JSON.parse(after.stock[0].raw_fields_json)[24]),after.stock[0].quantity);
   assert.equal(after.sales.length,before.sales.length+1);
   assert.equal(after.ledger.length,before.ledger.length+1);
   assert.equal(after.ledger.at(-1).user_id,1);assert.equal(after.ledger.at(-1).credit,b.paid);
   if(s.unit==="回"){assert.equal(after.usage[0].remaining,expected.next);assert.equal(after.usage[0].last_used_at_ms,before.usage[0].last_used_at_ms);}
   db.close();db=new DatabaseSync(file);db.exec("PRAGMA foreign_keys=ON");assert.deepEqual(state(db),after);
   assert.equal(buyPlayerStore(db,2,nextOpts).replayed,true);assert.deepEqual(state(db),after);
   assert.throws(()=>buyPlayerStore(db,2,{...nextOpts,quantity:s.reject}),/識別碼/);assert.deepEqual(state(db),after);
   const deny=oracle({...input,oldDurability:expected.next,elapsed:0,added:s.reject*5,quantity:s.reject,paid:s.reject*price,oldPrice:expected.tanka});
   assert.equal(deny.allowed,0);
   assert.throws(()=>buyPlayerStore(db,2,{...nextOpts,quantity:s.reject,requestId:"v105_limit_store"}),/五份/);assert.deepEqual(state(db),after);
   console.log("V105_STORE_PERSISTED "+JSON.stringify({unit:s.unit,oldDurability,elapsed:s.elapsed,added:input.added,paid:b.paid,cashback:b.cashback,actualDurability:actual.durability,actualF31:Number(expectedFields[31]),perl:expected,sourceLine:b.sourceLine,dbReopened:true,replayUnchanged:true,conflictRollback:true,limitRollback:true,controlledClock:true,controlledStock:true,http:false,human:false}));
  }finally{db.close();rmSync(dir,{recursive:true,force:true});}
 });
}
