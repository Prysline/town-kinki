import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {DIRECT_SALE_WAIT_SECONDS,DIRECT_SALE_MAX,projectDirectSale,resolveDirectSaleSelection} from "../src/inventory-direct-sale-source.mjs";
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


// Execute the original matching condition, exhausted skip, and actual sell
// branch over a list, without simulating login or writing original files.
function originalSelection(rows,name,category,now){
  const begin=basic.indexOf('if ($in_syo_hinmoku eq "$syo_hinmoku" && $in_syo_syubetu eq $syo_syubetu && $syo_syubetu ne "ギフト")',basic.indexOf("sub item_do {"));
  const finish=basic.indexOf('if ($in{\'command\'} eq "siyou"',begin);
  assert.ok(begin>=0&&finish>begin);
  const guard=basic.slice(begin,finish);
  assert.ok(guard.includes('$syo_taikyuu <= 0'));
  const fields=lib.match(/\((\$syo_syubetu,\$syo_hinmoku[^\n]+?)\)= split\(/)[1];
  const values=rows.map(row=>{
    const f=Array(33).fill("0");
    f[0]=row.category;f[1]=row.name;f[21]=String(row.durability);f[22]=row.unit;
    f[23]=String(row.intervalMinutes);f[26]=String(row.lastUsedAt);
    f[30]=String(row.purchasedAt);f[31]=String(row.unitPrice);
    return f.join("<>");
  });
  const p='BEGIN { *CORE::GLOBAL::time=sub(){0+$ENV{"ORACLE_NOW"}}; }\n'+wait+"\n"+cap+
    '\n($in_syo_hinmoku,$in_syo_syubetu)=splice(@ARGV,0,2); $money=123; $siyouzumi_flag=0; $idx=-1; $sold=-1; $failed=-1; @waits=(); sub error { $failed=$idx; die "cooldown"; } eval { foreach (@ARGV) { $idx++; '+
    '('+fields+')=split(/<>/,$_); '+guard+
    'if ($siyouzumi_flag==0) { '+block.replace('$print_messe .= "●$in_syo_hinmokuの売却は未だ出来ません。";','$print_messe .= "●$in_syo_hinmokuの売却は未だ出来ません。"; push @waits,$idx;').replace('$siyouzumi_flag = 1;','$siyouzumi_flag = 1; $sold=$idx;')+
    ' } } } }; print join("|",$@?"item-cooldown":$siyouzumi_flag?"sold":@waits?"purchase-wait":"not-found",$@?$failed:$sold,$money-123,join(",",@waits));';
  const [status,index,delta,waitList]=execFileSync("perl",["-e",p,name,category,...values],{encoding:"utf8",env:{...process.env,ORACLE_NOW:String(now)}}).split("|");
  return {status,index:Number(index)<0?null:Number(index),delta:Number(delta),waits:waitList?waitList.split(",").map(Number):[]};
}
test("direct sale actual Perl ordered name/category selection: skip exhausted, soft wait, hard cooldown, one whole row",()=>{
  const row={...base,name:"同名",category:"日用品"};
  const cases=[
    [row,{...row,unitPrice:999}],
    [{...row,purchasedAt:999941},{...row,unitPrice:999}],
    [{...row,lastUsedAt:999941,intervalMinutes:1},{...row,unitPrice:999}],
    [{...row,durability:0},{...row,unitPrice:999}],
    [{...row,durability:0,lastUsedAt:999940,intervalMinutes:1},{...row,unitPrice:999}],
    [{...row,category:"書籍"},{...row,name:"別名"},row],
    [{...row,purchasedAt:999941}],
    [{...row,name:"別名"}]
  ];
  for(const rows of cases){
    const js=resolveDirectSaleSelection({rows,name:row.name,category:row.category,now:row.now});
    const perl=originalSelection(rows,row.name,row.category,row.now);
    assert.deepEqual({status:js.status,index:js.index,delta:js.price??0,waits:js.waits},perl);
  }
  const gift={...row,category:"ギフト"};
  const js=resolveDirectSaleSelection({rows:[gift],name:gift.name,category:gift.category,now:gift.now});
  assert.deepEqual({status:js.status,index:js.index,delta:js.price??0,waits:js.waits},originalSelection([gift],gift.name,gift.category,gift.now));
});

test("original purchase replenishment f31 resets tanka before division; source-only evidence",()=>{
  const command=readFileSync(new URL("../../command.pl",import.meta.url),"utf8");
  const start=command.indexOf("if($syo_taikyuu > 0){",command.indexOf("sub buy_syouhin {"));
  const end=command.indexOf("\n\t\t\t}\n\n\t\t\t$motteru_flag",start);
  assert.ok(start>=0&&end>start);
  const block=command.slice(start,end);
  assert.ok(block.includes("$tanka = 0;"));
  const cases=[
    [120,3,8,1000,0,"off",125],
    [120,3,8,1000,100,"on",112],
    [900,0,5,1000,100,"on",180],
    [0,3,8,1000,0,"off",125]
  ];
  for(const [old,remaining,next,paid,cashback,flag,expected] of cases){
    const p='($tanka,$nokotteru_taikyuu,$syo_taikyuu,$katta_nedan,$cashback_kingaku,$cashback_flag)=@ARGV; '+block+' print $tanka;';
    const result=Number(execFileSync("perl",["-e",p,...[old,remaining,next,paid,cashback,flag].map(String)],{encoding:"utf8"}));
    assert.equal(result,expected);
  }
  // This test pins only the frozen source fragment. It does not claim that
  // existing Web weighted purchase/replenishment semantics are equivalent.
});
