import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync,writeFileSync,mkdtempSync,mkdirSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {execFileSync} from "node:child_process";

const source=name=>readFileSync(new URL("../../"+name,import.meta.url),"utf8");
const lib=source("town_lib.pl");
const decoder=lib.match(/^sub syouhin_sprit\s*\{[\s\S]*?^\}/m)?.[0];
const encoder=lib.match(/^sub syouhin_temp\s*\{[\s\S]*?^\}/m)?.[0];
assert.ok(decoder&&encoder);
const time=1800000000;
const record=f=>f.join("<>")+"<>\n";
const row=(category,name,durability=1,unit="回")=>{
  const f=Array.from({length:33},(_,i)=>String(i));
  f[0]=category;f[1]=name;f[9]="無";f[21]=String(durability);f[22]=unit;
  f[23]="30";f[26]="0";f[29]="memo";f[30]=String(time-86400);f[31]="17";f[32]="0";
  return f;
};
function extract(file,name,next){
  const s=source(file),start=s.indexOf("sub "+name);
  const end=next?s.indexOf("\nsub "+next,start):s.length;
  assert.ok(start>=0&&end>start);
  const block=s.slice(start,end);
  assert.ok(block.includes("foreach $one_kounyuu_item (@my_kounyuu_list)")&&
    block.includes("push @new_myitem_hairetu,$syo_temp0;")&&block.includes("print OUT @new_myitem_hairetu;"));
  return block;
}
function sourcePrize(block,category,name){
  const hit=block.split("\n").find(line=>line.includes("'"+category+"<>"+name+"<>"));
  assert.ok(hit,category+"/"+name);
  const raw=hit.match(/'([^']+?)\\n'/)?.[1];
  assert.ok(raw?.endsWith("<>"));
  const fields=raw.slice(0,-2).split("<>");
  assert.equal(fields.length,33);
  return fields;
}
function oracle(block,call,rows,arg,mode="week"){
  const root=mkdtempSync(join(tmpdir(),"town-original-item-get-"));
  try{
    const dir=join(root,"member","oracle");mkdirSync(dir,{recursive:true});
    const file=join(dir,"mono.cgi");writeFileSync(file,rows.map(record).join(""));
    const perl='BEGIN { *CORE::GLOBAL::time=sub(){0+$ENV{"ORACLE_NOW"}}; }\n'+
      decoder+"\n"+encoder+"\n"+block+
      '\nsub error { die $_[0]; } $k_id="oracle"; $syoyuu_gendosuu=25; $oba_power=$ARGV[1]; $kensa_flag=-1; &'+
      call+'($ARGV[0]); print $kensa_flag;';
    const flag=Number(execFileSync("perl",["-e",perl,String(arg),mode],{
      cwd:root,encoding:"utf8",env:{...process.env,ORACLE_NOW:String(time)}
    }));
    const contents=readFileSync(file,"utf8");
    const actual=contents?contents.trimEnd().split("\n").map(line=>{
      assert.ok(line.endsWith("<>"));return line.slice(0,-2).split("<>");
    }):[];
    assert.ok(actual.every(f=>f.length===33));
    return {flag,rows:actual};
  }finally{rmSync(root,{recursive:true,force:true});}
}

test("原封事件／鬥技場／大阪／共用 item_get：同名同類全部原位累加、零耐久原列、無匹配 append 與全列容量",()=>{
  const river=extract("event.pl","get_itm{","get_itm2");
  const santa=extract("event.pl","get_itm2{","event_kiroku");
  const battle=extract("battle.cgi","otosi_item {");
  const osaka=extract("obatyan.cgi","get_itm{");
  const generic=extract("town_lib.pl","item_get{");
  const given=row("ゲットアイテム","一般取得",4);
  const cases=[
    {block:river,call:"get_itm",arg:0,prize:sourcePrize(river,"ゲットアイテム","英文解釈教室")},
    {block:santa,call:"get_itm2",arg:2,prize:sourcePrize(santa,"ゲットアイテム","４次元福袋")},
    {block:battle,call:"otosi_item",arg:0,prize:sourcePrize(battle,"MB","薬草")},
    {block:osaka,call:"get_itm",arg:1,prize:sourcePrize(osaka,"ゲットアイテム","関西弁翻訳機")},
    {block:generic,call:"item_get",arg:record(given),prize:given}
  ];
  for(const {block,call,arg,prize} of cases){
    const [category,name]=prize,amount=Number(prize[21]);
    assert.ok(amount>0);
    const first=row("日用品","先頭",2),last=row("日用品","末尾",3);
    const a=row(category,name,2,prize[22]),b=row(category,name,0,prize[22]);
    const other=row("別分類",name,7,prize[22]);
    const initial=[first,a,other,b,last];
    const expected=initial.map(f=>{const copy=[...f];
      if(f[0]===category&&f[1]===name)copy[21]=String(Number(f[21])+amount);
      return copy;
    });
    assert.deepEqual(oracle(block,call,initial,arg),{flag:1,rows:expected},name+" duplicate and zero raw row");
    const appended=[...prize];appended[30]=String(time);appended[32]="";
    assert.deepEqual(oracle(block,call,[first,other,last],arg),{flag:0,rows:[first,other,last,appended]},name+" append");
    const full=[...initial,...Array.from({length:20},(_,i)=>row("日用品","保留"+i))];
    assert.equal(full.length,25);
    assert.deepEqual(oracle(block,call,full,arg),{flag:2,rows:full},name+" raw row cap even on match");
  }
});
