import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {ordinaryReplenishmentAllowed,ordinaryReplenishedDurability} from "../src/purchase-replenishment.mjs";
const src=readFileSync(new URL("../../command.pl",import.meta.url),"utf8");
const begin=src.indexOf('if ($syo_taikyuu_tani eq "日"){',src.indexOf("$motteru_flag =0;",src.indexOf("sub buy_syouhin {")));
const end=src.indexOf("\n\t\t\t}\n\n\t\t\t$motteru_flag",begin);
assert.ok(begin>=0&&end>begin);
const block=src.slice(begin,end);
assert.ok(block.includes("$tanka = 0;")&&block.includes("$item_kosuuseigen <= $nokoriset")&&block.includes("$item_kosuuseigen < $motikosuu"));
test("V103 independent frozen Perl renewal positive remaining matrix",()=>{
  const cases=[];
  for(const unit of ["日","回"])for(const perUnit of [1,2,4,5,10])for(let quantity=1;quantity<=5;quantity++)
    for(let remaining=1;remaining<=5*perUnit+2;remaining++)for(const rebate of [0,113]){
      cases.push({unit,perUnit,quantity,remaining,added:perUnit*quantity,paid:1003,rebate,oldPrice:997});
    }
  const perl='use utf8; use JSON::PP; BEGIN { *CORE::GLOBAL::time=sub(){1000000}; } sub error { die "V103_LIMIT"; } local $/; my $cases=decode_json(<STDIN>); my @results; for my $c (@$cases) { ($syo_taikyuu_tani,$syo_taikyuu,$katta_taikyuu,$in{"kosuu"},$katta_nedan,$cashback_kingaku,$tanka)=@{$c}{qw(unit remaining added quantity paid rebate oldPrice)}; $cashback_flag=$cashback_kingaku?"on":"off"; $syo_kounyuubi=time; $item_kosuuseigen=5; $nokotteru_taikyuu=0; eval { '+block+' }; if($@){die $@ unless $@ =~ /V103_LIMIT/; push @results,{allowed=>0};} else {push @results,{allowed=>1,next=>0+$syo_taikyuu,tanka=>0+$tanka};} } print encode_json([@results]);';
  const oracle=JSON.parse(execFileSync("perl",["-e",perl],{input:JSON.stringify(cases),encoding:"utf8",maxBuffer:4*1024*1024}));
  assert.equal(oracle.length,cases.length);
  let accepted=0,rejected=0,overFive=0;
  for(const [i,c] of cases.entries()){
    const o=oracle[i],allowed=ordinaryReplenishmentAllowed(c.remaining,c.added,c.quantity,c.unit,5);
    assert.equal(allowed,Boolean(o.allowed),JSON.stringify(c));
    if(!allowed){rejected++;continue;}
    accepted++;
    const next=ordinaryReplenishedDurability(c.remaining,c.added,c.quantity,c.unit);
    assert.equal(next,o.next,JSON.stringify(c));
    assert.equal(o.tanka,Math.trunc((c.paid-c.rebate)/next),JSON.stringify(c));
    if(next>c.perUnit*5)overFive++;
  }
  assert.ok(accepted>0&&rejected>0&&overFive>0);
  console.log("V103_RENEWAL_MATRIX "+JSON.stringify({cases:cases.length,accepted,rejected,overFive,scope:"positive ordinary remaining; source f31 arithmetic, not actual purchase adapter",human:false}));
});
