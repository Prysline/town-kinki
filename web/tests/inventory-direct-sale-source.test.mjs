import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {DIRECT_SALE_WAIT_SECONDS,DIRECT_SALE_MAX,projectDirectSale} from "../src/inventory-direct-sale-source.mjs";
const basic=readFileSync(new URL("../../basic.cgi",import.meta.url),"utf8");
const lib=readFileSync(new URL("../../town_lib.pl",import.meta.url),"utf8");
const wait=basic.match(/^\$uritobasi_kisei = \d+;/m)?.[0];
const cap=basic.match(/^\$uritobasi_jyougen = \d+;/m)?.[0];
const marker=basic.indexOf("#==========売却の場合==========#",basic.indexOf("sub item_do {"));
assert.ok(marker>=0);
const start=basic.indexOf("$now_time = time;",marker);
const end=basic.indexOf("\n\t\t\t}\n\t\t}\n\t\tif ($syo_taikyuu",start);
assert.ok(start>marker&&end>start);
const block=basic.slice(start,end);
assert.ok(block.includes("$money += $baikyaku_hyouzi;")&&block.includes("next;"));
function original(c){
  const p='BEGIN { *CORE::GLOBAL::time=sub(){0+$ENV{"ORACLE_NOW"}}; }\n'+wait+"\n"+cap+
    '\n($syo_kounyuubi,$syo_siyou_date,$syo_kankaku,$syo_taikyuu,$syo_taikyuu_tani,$tanka)=@ARGV; '+
    '$money=123; $siyouzumi_flag=0; sub error { die "cooldown"; } eval { foreach (1) { '+block+
    '} }; print join(",", $@?"item-cooldown":$siyouzumi_flag?"sold":"purchase-wait", $money-123);';
  const [status,delta]=execFileSync("perl",["-e",p,String(c.purchasedAt),String(c.lastUsedAt),
    String(c.intervalMinutes),String(c.durability),c.unit,String(c.unitPrice)],
    {encoding:"utf8",env:{...process.env,ORACLE_NOW:String(c.now)}}).split(",");
  return {status,delta:Number(delta)};
}
const base={now:1000000,purchasedAt:999940,lastUsedAt:0,intervalMinutes:0,durability:3,unit:"回",unitPrice:150};
test("direct inventory sale uses original f31, not f17 or resale provenance; frozen wait and cap",()=>{
  assert.equal(wait,"$uritobasi_kisei = "+DIRECT_SALE_WAIT_SECONDS+";");
  assert.equal(cap,"$uritobasi_jyougen = "+DIRECT_SALE_MAX+";");
  const fields=lib.match(/\((\$syo_syubetu,\$syo_hinmoku[^\n]+?)\)= split\(/)[1].split(",");
  assert.equal(fields.length,33);
  assert.equal(fields[17],"$syo_nedan");
  assert.equal(fields[31],"$tanka");
  assert.deepEqual(projectDirectSale(base),{status:"sold",remaining:3,price:450});
});
test("direct inventory sale actual Perl branch: purchase boundary, cooldown, whole durability, day floor and cap",()=>{
  const cases=[
    {...base,purchasedAt:999941},base,{...base,purchasedAt:999939},
    {...base,lastUsedAt:999941,intervalMinutes:1},
    {...base,lastUsedAt:999940,intervalMinutes:1},
    {...base,lastUsedAt:999939,intervalMinutes:1},
    {...base,durability:5,unitPrice:20000001},
    {...base,durability:5,unitPrice:20000000},
    {...base,durability:1,unitPrice:0},
    {...base,unit:"日",purchasedAt:1000000-86399},
    {...base,unit:"日",purchasedAt:1000000-86400},
    {...base,unit:"日",purchasedAt:1000000-172800},
    // Raw forged item_do edge only: normal item view removes expired days
    // and does not offer zero durability. Do not expose these through UI.
    {...base,unit:"日",purchasedAt:1000000-259200},
    {...base,unit:"日",purchasedAt:1000000-345600},
    {...base,durability:0}
  ];
  for(const c of cases){
    const js=projectDirectSale(c),p=original(c);
    assert.equal(js.status,p.status,JSON.stringify(c));
    assert.equal(js.price??0,p.delta,JSON.stringify(c));
  }
  assert.equal(projectDirectSale(cases[10]).remaining,2);
  assert.equal(projectDirectSale(cases[13]).price,-150);
});
test("direct sale source projection rejects malformed fields instead of inventing prices",()=>{
  for(const patch of [{unitPrice:null},{unitPrice:-1},{durability:1.5},{intervalMinutes:NaN},{unit:"unknown"}])
    assert.throws(()=>projectDirectSale({...base,...patch}),/無效原版出售欄位/);
});
