import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync,mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {execFileSync} from "node:child_process";
import {STAT_KEYS,decodeLegacyText} from "../src/engine.mjs";
import {initBankTables} from "../src/banking.mjs";
import {initLegacyItemUseTables,useLegacyItem} from "../src/legacy-item-use.mjs";
import {parseLegacyRetailCatalog,initRetailTables,ensureRetailDay,buyRetailItem} from "../src/retail.mjs";

const source=readFileSync(new URL("../../command.pl",import.meta.url),"utf8");
const begin=source.indexOf('if ($syo_taikyuu_tani eq "日"){',source.indexOf("$motteru_flag =0;",source.indexOf("sub buy_syouhin {")));
const end=source.indexOf("\n\t\t\t}\n\n\t\t\t$motteru_flag",begin);
assert.ok(begin>=0&&end>begin);
const block=source.slice(begin,end);
assert.ok(block.includes("$tanka = 0;")&&block.includes("$item_kosuuseigen <= $nokoriset")&&block.includes("$item_kosuuseigen < $motikosuu"));
function oracle(c){
  const perl='use utf8; use JSON::PP; BEGIN { *CORE::GLOBAL::time=sub(){1000000}; } sub error { die "V104_LIMIT"; } local $/; my $c=decode_json(<STDIN>); ($syo_taikyuu_tani,$syo_taikyuu,$katta_taikyuu,$in{"kosuu"},$katta_nedan,$tanka)=@{$c}{qw(unit oldDurability added quantity paid oldPrice)}; $cashback_flag="off"; $cashback_kingaku=0; $syo_kounyuubi=time-$c->{elapsed}*86400; $item_kosuuseigen=5; $nokotteru_taikyuu=0; eval { '+block+' }; if($@){die $@ unless $@ =~ /V104_LIMIT/; print encode_json({allowed=>0});} else {print encode_json({allowed=>1,next=>0+$syo_taikyuu,tanka=>0+$tanka});}';
  return JSON.parse(execFileSync("perl",["-e",perl],{input:JSON.stringify(c),encoding:"utf8"}));
}
const catalog=parseLegacyRetailCatalog(decodeLegacyText(readFileSync(new URL("../../dat_dir/syouhin.cgi",import.meta.url))));
const start=1760000000000,day="2026-10-09";
function setup(db){
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE users(id INTEGER PRIMARY KEY); CREATE TABLE characters(user_id INTEGER PRIMARY KEY REFERENCES users(id),money INTEGER NOT NULL,bank INTEGER NOT NULL,town_id INTEGER NOT NULL,stats_json TEXT,body_energy INTEGER,brain_energy INTEGER,recovered_at INTEGER,health_index INTEGER,weight REAL,height INTEGER,bmi REAL,last_meal_at INTEGER); INSERT INTO users VALUES(1),(2); INSERT INTO characters(user_id,money,bank,town_id) VALUES(1,9999999,9999999,0),(2,9999999,9999999,0);");
  db.prepare("UPDATE characters SET stats_json=?,body_energy=25,brain_energy=35,recovered_at=?,health_index=50,weight=60,height=165,bmi=22,last_meal_at=0").run(JSON.stringify(Object.fromEntries(STAT_KEYS.map(k=>[k,20]))),start);
  initBankTables(db);initLegacyItemUseTables(db);initRetailTables(db);
}
const held=db=>db.prepare("SELECT * FROM legacy_inventory_items WHERE user_id=1 ORDER BY id").all();
const state=db=>({
  held:held(db),usage:db.prepare("SELECT * FROM legacy_item_usage WHERE user_id=1 ORDER BY source_line").all(),
  money:db.prepare("SELECT user_id,money,bank FROM characters ORDER BY user_id").all(),
  purchases:db.prepare("SELECT * FROM retail_purchases ORDER BY id").all(),
  stock:db.prepare("SELECT * FROM retail_stock ORDER BY shop,sku").all()
});
for(const scenario of [
  {name:"無駄知識を覚える本",unit:"日",first:4,second:2,elapsed:1},
  {name:"油取り紙",unit:"回",first:1,second:1,elapsed:0}
]){
  test("V104 actual retail "+scenario.unit+" persisted f31 vs frozen Perl",()=>{
    const dir=mkdtempSync(join(tmpdir(),"v104-renewal-")),file=join(dir,"game.sqlite");
    let db=new DatabaseSync(file);
    try{
      setup(db);
      const item=catalog.find(x=>x.name===scenario.name);
      assert.ok(item&&item.durabilityUnit===scenario.unit&&item.durability>1);
      ensureRetailDay(db,[item],day,()=>0);
      const opts={shop:"depart1",sku:item.sku,now:start,day,quantity:scenario.first,requestId:"v104_first_purchase",hasBuilding:()=>true};
      const first=buyRetailItem(db,1,[item],opts);
      assert.equal(first.paid,item.unitPrice*scenario.first);
      const old=held(db)[0],raw=JSON.parse(old.raw_fields_json);
      assert.equal(raw.length,33);assert.equal(Number(raw[31]),Math.trunc(first.paid/old.durability));
      let at=start+scenario.elapsed*86400000,oldDurability=old.durability;
      if(scenario.unit==="回"){
        at=start+60001;
        const used=useLegacyItem(db,1,first.sourceLine,"v104_actual_use",at);
        assert.equal(used.replayed,false);
        const usage=db.prepare("SELECT * FROM legacy_item_usage WHERE user_id=1 AND source_line=?").get(first.sourceLine);
        assert.equal(usage.remaining,old.durability-1);
        oldDurability=usage.remaining;at++;
      }
      const nextDay=scenario.elapsed?"2026-10-10":day;
      ensureRetailDay(db,[item],nextDay,()=>0);
      const before=state(db);
      const c={unit:scenario.unit,oldDurability,elapsed:scenario.elapsed,added:item.durability*scenario.second,quantity:scenario.second,paid:item.unitPrice*scenario.second,oldPrice:Number(raw[31])};
      const expected=oracle(c);
      assert.equal(expected.allowed,1);
      const nextOpts={...opts,now:at,day:nextDay,quantity:scenario.second,requestId:"v104_second_purchase"};
      const receipt=buyRetailItem(db,1,[item],nextOpts);
      assert.equal(receipt.paid,c.paid);assert.equal(receipt.merged,true);assert.equal(receipt.sourceLine,first.sourceLine);
      const after=state(db),actual=after.held[0],fields=JSON.parse(actual.raw_fields_json);
      assert.equal(after.held.length,1);assert.equal(actual.id,old.id);
      assert.equal(actual.durability,expected.next);assert.equal(Number(fields[31]),expected.tanka);
      assert.equal(Number(fields[21]),expected.next);assert.equal(fields.length,33);
      const expectedFields=[...raw];expectedFields[21]=String(expected.next);expectedFields[31]=String(expected.tanka);
      if(scenario.unit==="日"){expectedFields[30]=String(Math.floor(at/1000));assert.ok(expected.next>5*item.durability);}
      assert.deepEqual(fields,expectedFields);
      assert.equal(after.money[0].money,before.money[0].money-c.paid);assert.deepEqual(after.money[1],before.money[1]);
      assert.equal(after.purchases.length,before.purchases.length+1);
      if(scenario.unit==="回"){assert.equal(after.usage[0].remaining,expected.next);assert.equal(after.usage[0].last_used_at_ms,before.usage[0].last_used_at_ms);}
      db.close();db=new DatabaseSync(file);db.exec("PRAGMA foreign_keys=ON");
      assert.deepEqual(state(db),after);
      assert.equal(buyRetailItem(db,1,[item],nextOpts).replayed,true);assert.deepEqual(state(db),after);
      if(scenario.unit==="日"){
        const denied=oracle({...c,oldDurability:expected.next,elapsed:0,added:item.durability,quantity:1,paid:item.unitPrice,oldPrice:expected.tanka});
        assert.equal(denied.allowed,0);
        assert.throws(()=>buyRetailItem(db,1,[item],{...nextOpts,quantity:1,requestId:"v104_reject_purchase"}),/5 件持有上限/);
        assert.deepEqual(state(db),after);
      }
      console.log("V104_RETAIL_PERSISTED "+JSON.stringify({unit:scenario.unit,sourceLine:first.sourceLine,oldDurability,elapsed:scenario.elapsed,added:c.added,paid:c.paid,oldF31:c.oldPrice,actualDurability:actual.durability,actualF31:Number(fields[31]),perl:expected,dbReopened:true,replayUnchanged:true,controlledClock:true,controlledStock:true,http:false,human:false}));
    }finally{db.close();rmSync(dir,{recursive:true,force:true});}
  });
}
