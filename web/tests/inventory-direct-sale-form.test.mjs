import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync,writeFileSync,mkdtempSync,mkdirSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {execFileSync} from "node:child_process";
import {projectFrozenDirectSaleForms,resolveDirectSaleSelection} from "../src/inventory-direct-sale-source.mjs";

// Full frozen item body and real mono file/codec, adapted from independent
// V109 evidence; no item_do syntax adaptation or production HTTP implied.
const basic=readFileSync(new URL("../../basic.cgi",import.meta.url),"utf8");
const lib=readFileSync(new URL("../../town_lib.pl",import.meta.url),"utf8");
const start=basic.indexOf("sub item {"),end=basic.indexOf("sub item_do {",start);
const cb=lib.indexOf("sub syouhin_sprit{"),sb=lib.indexOf("sub syouhin_temp{",cb),ce=lib.indexOf("\n}",sb);
assert.ok(start>=0&&end>start&&cb>=0&&sb>cb&&ce>sb);
const config=["uritobasi_kisei","uritobasi_jyougen","oyatu_kisei","botangata","nijyu_ok"].map(key=>{
  const m=basic.match(new RegExp("^\\$"+key+"\\s*=\\s*[^;]+;","m"));assert.ok(m,key);return m[0];
});
assert.deepEqual(config.slice(2),["$oyatu_kisei = 'no';","$botangata = 'yes';","$nijyu_ok = 'no';"]);
const now=1700000000;
const row=(name,category,patch={})=>({name,category,durability:3,unit:"回",intervalMinutes:1,lastUsedAt:0,purchasedAt:now-120,unitPrice:12,...patch});
function originalForms(rows,mealCooldownUntil){
  const dir=mkdtempSync(join(tmpdir(),"a1360-item-")),folder=join(dir,"member","a1360");
  try{
    mkdirSync(folder,{recursive:true});
    const f=rows.map(r=>{
      const a=Array(33).fill("0");Object.assign(a,{0:r.category,1:r.name,9:"無",21:String(r.durability),22:r.unit,23:String(r.intervalMinutes),26:String(r.lastUsedAt),30:String(r.purchasedAt),31:String(r.unitPrice)});
      return a.join("<>")+"<>\n";
    });
    writeFileSync(join(folder,"mono.cgi"),f.join(""));
    const runner=join(dir,"runner.pl");
    writeFileSync(runner,"BEGIN { *CORE::GLOBAL::time = sub () { "+now+" }; }\n"+config.join("\n")+"\n"+
      '$k_id="a1360"; $money=1000; $taijuu=60; $sintyou=170; $syokuzi_kankaku=0; $last_syokuzi='+mealCooldownUntil+';\n'+
      'sub error { die join(" ",@_); } sub lock {} sub unlock {} sub header {} sub hooter {} sub byou_hiduke {} sub check_BMI {} sub temp_routin {} sub log_kousin {}\n'+
      lib.slice(cb,ce+2)+"\n"+basic.slice(start,end)+"\n&item;\n");
    const html=execFileSync("perl",[runner],{cwd:dir,encoding:"utf8",env:{...process.env,LC_ALL:"C"}});
    return rows.map(r=>{
      const hidden='value="'+r.name+"\t"+r.category+'" name="syo_hinmoku">';
      const index=html.indexOf(hidden);
      if(index<0)return {useForm:false,saleForm:false};
      const finish=html.indexOf("</form>",index);
      assert.ok(finish>index);
      return {useForm:true,saleForm:html.slice(index,finish).includes('value="baikyaku" name="command"')};
    });
  }finally{rmSync(dir,{recursive:true,force:true});}
}
test("frozen complete item forms: cross-category name gate, exhausted cooling, expired days, exact buy/meal boundaries",()=>{
  const cases=[
    [row("same","A",{lastUsedAt:now-59}),row("same","B")],
    [row("same","A",{durability:0,lastUsedAt:now-59}),row("same","B")],
    [row("same","A",{unit:"日",durability:1,purchasedAt:now-86400,lastUsedAt:now-59}),row("same","B")],
    [row("same","ギフト",{lastUsedAt:now-59}),row("same","B")],
    [row("same","A",{lastUsedAt:now-60}),row("fresh","B",{purchasedAt:now-59}),row("boundary","B",{purchasedAt:now-60})],
    [row("food","食料品"),row("fast","ファーストフード"),row("ordinary","A")]
  ];
  for(const rows of cases){
    for(const mealCooldownUntil of [now,now+1]){
      assert.deepEqual(projectFrozenDirectSaleForms({rows,now,mealCooldownUntil}),originalForms(rows,mealCooldownUntil),JSON.stringify({rows,mealCooldownUntil}));
    }
  }
  const rows=cases[0];
  assert.deepEqual(projectFrozenDirectSaleForms({rows,now,mealCooldownUntil:now}),[{useForm:false,saleForm:false},{useForm:false,saleForm:false}]);
  const raw=resolveDirectSaleSelection({rows,name:"same",category:"B",now});
  assert.equal(raw.status,"sold");assert.equal(raw.index,1);assert.equal(raw.price,36);
  assert.throws(()=>projectFrozenDirectSaleForms({rows,now}),/無效原版出售表單資料/);
});
