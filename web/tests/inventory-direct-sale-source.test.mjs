import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {planLegacyMonoItemWriteback} from "../src/legacy-mono-order.mjs";
import {ordinaryReplenishedDurability,ordinaryReplenishmentAllowed} from "../src/purchase-replenishment.mjs";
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

 
// Run the entire existing-row purchase loop, including the real 33-field
// decoder/encoder. No reconstructed price formula is used in the oracle.
test("original replenishment round-trips 33 fields in mono.cgi order for day/count and cashback",()=>{
  const command=readFileSync(new URL("../../command.pl",import.meta.url),"utf8");
  const start=command.indexOf("$motteru_flag =0;\n\t@new_myitem_list = ();",command.indexOf("sub buy_syouhin {"));
  const end=command.indexOf("$katta_syouhin = $katta_syouhin_tmp;",start);
  assert.ok(start>=0&&end>start);
  const block=command.slice(start,end);
  const decoder=lib.match(/^sub syouhin_sprit\s*\{[\s\S]*?^\}/m)?.[0];
  const encoder=lib.match(/^sub syouhin_temp\s*\{[\s\S]*?^\}/m)?.[0];
  assert.ok(decoder&&encoder&&block.includes("$tanka = 0;"));
  const now=1000000;
  const row=(name,unit,dur,at,price)=>{
    const f=Array.from({length:33},(_,i)=>String(i));
    f[0]="日用品";f[1]=name;f[9]="通常";f[21]=String(dur);f[22]=unit;
    f[23]="1";f[26]="123";f[29]="memo";f[30]=String(at);f[31]=String(price);f[32]="0";
    return f;
  };
  const first=row("先購入","回",4,700000,77);
  const last=row("後購入","回",2,900000,88);
  const cases=[
    {unit:"回",old:3,at:900000,added:5,quantity:1,rebate:0,next:8,price:125},
    {unit:"回",old:3,at:900000,added:5,quantity:1,rebate:100,next:8,price:112},
    {unit:"日",old:10,at:now-2*86400,added:5,quantity:1,rebate:0,next:13,price:76},
    {unit:"日",old:10,at:now-2*86400,added:5,quantity:1,rebate:100,next:13,price:69},
    // Original remainder is modulo total purchased durability, not one unit.
    {unit:"日",old:9,at:now-2*86400,added:8,quantity:2,rebate:0,next:19,price:52},
    // Same durability as the actual five-day book bought twice by each Web route.
    {unit:"日",old:10,at:now-2*86400,added:10,quantity:2,rebate:0,next:23,price:43},
    {unit:"日",old:10,at:now-2*86400,added:10,quantity:2,rebate:100,next:23,price:39},
    {unit:"日",old:20,at:now-86400,added:10,quantity:2,rebate:0,next:34,price:29}
  ];
  for(const c of cases){
    const held=row("續購",c.unit,c.old,c.at,120);
    const args=[c.added,c.quantity,c.rebate,c.rebate?"on":"off",
      ...[first,held,last].map(f=>f.join("<>")+"<>\n")].map(String);
    const perl='BEGIN { *CORE::GLOBAL::time=sub(){0+$ENV{"ORACLE_NOW"}}; }\n'+
      decoder+"\n"+encoder+
      '\nsub error { die $_[0]; } ($katta_taikyuu,$in{"kosuu"},$cashback_kingaku,$cashback_flag)=splice(@ARGV,0,4); '+
      '@my_item_list=@ARGV; $katta_syouhin="續購"; $katta_syubetu_b="日用品"; $katta_nedan=1000; $item_kosuuseigen=5; $in{"siharaihouhou"}="現金"; $money=10000; '+
      block+' print "$motteru_flag,$money\\n",@new_myitem_list;';
    const lines=execFileSync("perl",["-e",perl,...args],{
      encoding:"utf8",env:{...process.env,ORACLE_NOW:String(now)}
    }).trimEnd().split("\n");
    assert.equal(lines.shift(),"1,9000");
    const actual=lines.map(line=>{assert.ok(line.endsWith("<>"));return line.slice(0,-2).split("<>");});
    const expected=[...held];
    expected[21]=String(c.next);expected[31]=String(c.price);
    if(c.unit==="日")expected[30]=String(now);
    assert.deepEqual(actual,[first,expected,last],JSON.stringify(c));
    assert.ok(actual.every(f=>f.length===33));
  }
});

test("ordinary renewal original Perl precheck day old sets vs count resulting sets",()=>{
  const command=readFileSync(new URL("../../command.pl",import.meta.url),"utf8");
  const start=command.indexOf('if ($syo_taikyuu_tani eq "日"){',command.indexOf("$motteru_flag =0;",command.indexOf("sub buy_syouhin {")));
  const end=command.indexOf("if($syo_taikyuu > 0){",start);
  assert.ok(start>=0&&end>start);
  const block=command.slice(start,end);
  assert.ok(block.includes("$item_kosuuseigen <= $nokoriset")&&block.includes("$item_kosuuseigen < $motikosuu"));
  const now=1000000;
  for(const [unit,remaining,added,quantity,ok,next] of [
    ["日",19,10,2,true,34],["日",20,10,2,true,30],["日",24,10,2,false,null],
    ["日",25,5,1,false,null],["日",34,5,1,false,null],
    ["日",19,25,5,true,59],["回",15,10,2,true,25],["回",16,10,2,false,null]
  ]){
    const p='BEGIN { *CORE::GLOBAL::time=sub(){0+$ENV{"ORACLE_NOW"}}; } sub error { die "ORIGINAL_LIMIT"; } '+
      '($syo_taikyuu_tani,$syo_taikyuu,$katta_taikyuu,$in{"kosuu"})=@ARGV; $syo_kounyuubi=time; $item_kosuuseigen=5; eval { '+block+' }; print $@ ? ($@ =~ /ORIGINAL_LIMIT/ ? "reject" : die $@) : "ok,$syo_taikyuu";';
    const actual=execFileSync("perl",["-e",p,...[unit,remaining,added,quantity].map(String)],{encoding:"utf8",env:{...process.env,ORACLE_NOW:String(now)}});
    assert.equal(actual,ok?"ok,"+next:"reject");
    assert.equal(ordinaryReplenishmentAllowed(remaining,added,quantity,unit,5),ok);
    if(ok)assert.equal(ordinaryReplenishedDurability(remaining,added,quantity,unit),next);
  }
});

// This is a frozen ordering/cleanup fragment, not the full HTML item action.
// Run the original category conversion and sort, then the original write-loop
// eligibility guard, encoder, and equipment prefix. The fixture uses a positive
// interval so the omitted display-only formatting is immaterial to these rows.
test("original item view persists category and received-gift durability ordering with equipment prefix",()=>{
  const itemStart=basic.indexOf("sub item {");
  const orderStart=basic.indexOf("$i = 0;\n\t@aitem_giftsyo = ();",itemStart);
  const orderEndMarker="@alldata = (@itemgift,@itemsonota);";
  const orderEnd=basic.indexOf(orderEndMarker,orderStart)+orderEndMarker.length;
  const writeLoop=basic.indexOf("foreach (@alldata) {",basic.indexOf("@shiyozumi_hin = ();",orderEnd));
  const guardStart=basic.indexOf('if ($syo_taikyuu_tani eq "日"){',writeLoop);
  const guardEnd=basic.indexOf('if ($syo_syubetu ne "ギフト"){',guardStart);
  const prefixStart=basic.indexOf("foreach(@soubihin){",guardEnd);
  const prefixEnd=basic.indexOf("}",prefixStart)+1;
  assert.ok(itemStart>=0&&orderStart>itemStart&&orderEnd>orderStart&&writeLoop>orderEnd&&guardStart>writeLoop&&guardEnd>guardStart&&prefixStart>guardEnd&&prefixEnd>prefixStart);
  const decoder=lib.match(/^sub syouhin_sprit\s*\{[\s\S]*?^\}/m)?.[0];
  const encoder=lib.match(/^sub syouhin_temp\s*\{[\s\S]*?^\}/m)?.[0];
  assert.ok(decoder&&encoder);
  const now=1000000;
  const row=(category,name,dur,price,patch={})=>{
    const f=Array(33).fill("0");
    f[0]=category;f[1]=name;f[9]="無";f[21]=String(dur);f[22]="回";
    f[23]="1";f[26]="0";f[30]="999000";f[31]=String(price);
    for(const [i,v] of Object.entries(patch))f[Number(i)]=String(v);
    return f;
  };
  const book=row("書籍","book",4,70);
  const first=row("日用品","same",3,111);
  const second=row("日用品","same",3,222);
  const bigGift=row("ギフト商品","gift",5,0);
  const smallGift=row("ギフト商品","gift",1,0);
  const food=row("ギフト商品","meal",2,0,{9:"食料品"});
  const expired=row("日用品","expired",1,10,{22:"日",30:now-86400});
  const exhausted=row("日用品","exhausted",0,10);
  const cooling=row("日用品","cooling",0,10,{26:now-30});
  const equip1=["武器","weapon","1","2","3","4","5"];
  const equip2=["防具","armor","1","2","3","4","5"];
  const rows=[book,first,bigGift,equip1,food,expired,second,smallGift,equip2,exhausted,cooling];
  const p=decoder+"\n"+encoder+'\n@myitem_hairetu=@ARGV; $now_time=0+$ENV{"ORACLE_NOW"}; '+
    basic.slice(orderStart,orderEnd)+'\n @new_myitem_hairetu=(); foreach (@alldata) { &syouhin_sprit($_); '+
    basic.slice(guardStart,guardEnd)+' &syouhin_temp; push @new_myitem_hairetu,$syo_temp; } '+
    basic.slice(prefixStart,prefixEnd)+' print @new_myitem_hairetu;';
  const actual=execFileSync("perl",["-e",p,...rows.map(f=>f.join("<>")+"<>\n")],{encoding:"utf8",env:{...process.env,ORACLE_NOW:String(now)}}).trimEnd().split("\n").map(line=>{
    assert.ok(line.endsWith("<>"));
    return line.slice(0,-2).split("<>");
  });
  const foodAfter=[...food];foodAfter[0]="食料品";
  assert.deepEqual(actual,[equip2,equip1,smallGift,bigGift,first,second,cooling,book,foodAfter]);
  const ordinary=rows.filter(f=>f.length===33);
  const webRows=ordinary.map((f,i)=>({id:i+1,category:f[0],original_name:f[1],
    durability:Number(f[21]),durability_unit:f[22],purchased_at:Number(f[30]),
    raw_fields_json:JSON.stringify(f)}));
  const plan=planLegacyMonoItemWriteback(webRows,now*1000);
  assert.ok(plan);
  const webWritten=plan.kept.map(x=>{
    const f=[...ordinary[x.itemId-1]];f[0]=x.category;return f;
  });
  assert.deepEqual(webWritten,actual.filter(f=>f.length===33));
  assert.deepEqual(plan.removed.map(x=>ordinary[x.itemId-1][1]),["expired","exhausted"]);
  assert.equal(planLegacyMonoItemWriteback([...webRows,{...webRows[0]}],now*1000),null);
  // Within ordinary identical name/category, the view sort preserves prior order;
  // it does not sort by f31, acquisition date, or a Web source namespace.
  assert.deepEqual(actual.filter(f=>f[1]==="same").map(f=>f[31]),["111","222"]);
  assert.ok(basic.slice(prefixEnd,basic.indexOf("sub item_do {",prefixEnd)).includes("print OUT @new_myitem_hairetu;"));
});

test("original item_do equipment predicate depends on aitm_hiretu variable, not decoded current category",()=>{
  const itemDo=basic.indexOf("sub item_do {");
  const begin=basic.indexOf('if($aitm_hiretu eq "武器"',itemDo);
  const end=basic.indexOf("}",begin)+1;
  assert.ok(itemDo>=0&&begin>itemDo&&end>begin);
  const block=basic.slice(begin,end);
  const decoder=lib.match(/^sub syouhin_sprit\s*\{[\s\S]*?^\}/m)?.[0];
  assert.ok(decoder&&!decoder.includes("$aitm_hiretu")&&block.includes("push @soubihin,$_"));
  const weapon=["武器","weapon",1,2,3,4,5].join("<>")+"<>\n";
  const normal=Array(33).fill("0");normal[0]="日用品";normal[1]="ordinary";
  const row=normal.join("<>")+"<>\n";
  for(const [seed,expected] of [["",[]],["武器",[weapon,row]]]){
    const p=decoder+'\n$aitm_hiretu=shift @ARGV; foreach (@ARGV) { &syouhin_sprit($_); '+block+' } print @soubihin;';
    assert.equal(execFileSync("perl",["-e",p,seed,weapon,row],{encoding:"utf8"}),expected.join(""));
  }
  // This pins the variable dependency only, not a claim that a stale value is
  // reachable in the complete CGI request or should be reproduced as a Web bug.
});
