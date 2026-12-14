import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
const ref="f74e077780ed96f9b271f66e5afe63037c7c7403";
const git=(args,opts={})=>execFileSync("git",args,{maxBuffer:32*1024*1024,...opts});
assert.equal(git(["rev-parse",ref+"^{tree}"]).toString().trim(),"6d2c623bdddaa347c2db0ad53063eb737717f0a5");
const entries=git(["ls-tree","-r","-z",ref]).toString("utf8").split("\0").filter(Boolean).map(x=>{
 const m=x.match(/^(\d+) (\w+) ([0-9a-f]{40})\t([\s\S]+)$/);assert.ok(m,x);
 return {mode:m[1],type:m[2],sha:m[3],path:m[4]};
}).filter(x=>x.type==="blob");
assert.equal(entries.length,536);
assert.equal(entries.filter(x=>/\.(cgi|pl|pm)$/.test(x.path)).length,146);
const out=git(["cat-file","--batch"],{input:entries.map(x=>x.sha).join("\n")+"\n"});
let pos=0,totalBytes=0;const hits=[],all=new Map();
const targets=["金塊","金の塊"];
const encodings=["utf-8","shift_jis","euc-jp","iso-2022-jp"];
const bytes={
 "金塊":{"utf-8":"e98791e5a18a","shift_jis":"8be089f2","euc-jp":"b6e2b2f4"},
 "金の塊":{"utf-8":"e98791e381aee5a18a","shift_jis":"8be082cc89f2","euc-jp":"b6e2a4ceb2f4"}
};
for(const e of entries){
 const end=out.indexOf(10,pos);assert.ok(end>=pos);
 const h=out.subarray(pos,end).toString().match(/^([0-9a-f]{40}) blob (\d+)$/);assert.ok(h,e.path);assert.equal(h[1],e.sha);
 const n=Number(h[2]),b=out.subarray(end+1,end+1+n);assert.equal(b.length,n);assert.equal(out[end+1+n],10);
 pos=end+2+n;totalBytes+=n;all.set(e.path,b);
 const binary=b.includes(0);
 const seen=new Set();
 for(const enc of encodings){
  if(enc==="iso-2022-jp"&&!b.includes(Buffer.from([27,36])))continue;
  if(enc!=="iso-2022-jp"&&!targets.some(term=>b.includes(Buffer.from(bytes[term][enc],"hex"))))continue;
  let decoded;
  try{decoded=new TextDecoder(enc,{fatal:true}).decode(b);}catch{
   // Raw match in binary/invalid text remains reported, not silently dropped.
   for(const term of targets){const hex=bytes[term][enc];if(hex&&b.includes(Buffer.from(hex,"hex")))console.log("V72_RAW_UNDECODED "+JSON.stringify({path:e.path,sha:e.sha,term,enc,binary}));}
   continue;
  }
  for(const [i,line] of decoded.split(/\r?\n/).entries()){
   for(const term of targets)if(line.includes(term)){
    const k=term+":"+i;if(seen.has(k))continue;seen.add(k);
    hits.push({path:e.path,sha:e.sha,line:i+1,term,enc,binary,text:line.slice(0,300)});
   }
  }
 }
}
assert.equal(pos,out.length);
const source=p=>new TextDecoder("utf-8",{fatal:true}).decode(all.get(p));
const recipe=source("dat_dir/gousei.cgi").split(/\r?\n/)[11].split("<>");
assert.equal(recipe[1],"純金製ミグ25=金塊:5+ミグ25:5");
const award=source("dat_dir/otakara.cgi").split(/\r?\n/)[72].split("<>");
assert.deepEqual([award[0],award[1],award[9],award[17]],["金の箱","金塊","ステータス","50000000"]);
assert.ok([2,3,4,5,6,7,8,10,11,12,13,14,15,16,18,19,20].every(i=>award[i]==="0"));
const treasure=source("otakara.cgi");
assert.ok(treasure.includes('if ($syo_kouka ne "無"'));
assert.ok(treasure.includes('&takara_sutetasu;'));
assert.ok(treasure.includes('if ($print_messe eq "")'));
assert.ok(treasure.includes('$money += $syo_nedan;'));
const crafting=source("gouseiya.cgi");
assert.ok(crafting.includes('$syo_hinmoku eq $genryo1'));
assert.ok(hits.some(x=>x.path==="dat_dir/gousei.cgi"&&x.line===12&&x.term==="金塊"));
assert.ok(hits.some(x=>x.path==="dat_dir/otakara.cgi"&&x.line===73&&x.term==="金塊"));
for(const h of hits)console.log("V72_GOLD_HIT "+JSON.stringify(h));
console.log("V72_GOLD_SCAN "+JSON.stringify({ref,tree:"6d2c623bdddaa347c2db0ad53063eb737717f0a5",blobs:entries.length,totalBytes,programAndDataCGI:146,hits:hits.length,exactNameMatching:true,knownGoldBoxCashOnly:true,recipeRequiresGoldFive:true,staticOnly:true,dynamicOrExternalSourcesUnresolved:true,human:false}));
