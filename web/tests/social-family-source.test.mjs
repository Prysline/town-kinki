import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {parseFamilyRules,FAMILY_STATS,marriageEligible,coupleExpired,dateOutcome,childRankingOutcome,childRemittance,educationOutcome,feedingOutcome,independentJob} from "../src/social-family-source.mjs";
const src=n=>readFileSync(new URL("../../"+n,import.meta.url),"utf8");
const ini=src("town_ini.cgi"),kekkon=src("kekkon.cgi"),lib=src("town_lib.pl"),rules=parseFamilyRules(ini,kekkon,src("dat_dir/love.cgi"));
const now=2000000000,DAY=86400,stats=Object.fromEntries(FAMILY_STATS.map(k=>[k,100]));
test("SC-02 frozen configuration, complete date catalog and marriage thresholds",()=>{
 assert.equal(rules.dates.length,55);
 assert.deepEqual([rules.needLove,rules.maxPartners,rules.marriageTotal,rules.marriageEach,rules.loverExpiryDays,rules.spouseExpiryDays,rules.spouseBirth,rules.loverBirth,rules.careHours,rules.educationFee,rules.hungerDays,rules.maxAge,rules.divisor],[200,5,500,80,10,30,5,10,3,20000,7,40,1]);
 assert.equal(rules.enabled,true);assert.equal(rules.sameSex,true);assert.equal(rules.randomSex,true);
 assert.equal(marriageEligible(rules,[100,100,100,100,100]),true);
 assert.equal(marriageEligible(rules,[200,100,100,100,79]),false);
 assert.equal(marriageEligible(rules,[99,100,100,100,100]),false);
 for(const [kind,days] of [["lover",10],["spouse",30]]){
  assert.equal(coupleExpired(rules,kind,now,now+days*DAY),false);
  assert.equal(coupleExpired(rules,kind,now,now+days*DAY+1),true);
 }
});
test("SC-02 original date fees, alternation, cooldown and conditional RNG draws",()=>{
 const arg={kind:"lover",values:[0,0,0,0,0],nextDate:now,lastActor:2,actor:1,now,name:"テニスをする",balance:3000};
 const never=()=>{throw Error("unexpected RNG")};
 assert.deepEqual(dateOutcome(rules,arg,never),{memories:[2,0,1,2,0],total:5,cost:3000,balance:0,nextDate:now+18000,lastActor:1,message:"テニスをしました。",child:null});
 assert.throws(()=>dateOutcome(rules,{...arg,lastActor:1},never),/對方/);
 assert.throws(()=>dateOutcome(rules,{...arg,nextDate:now+1},never),/尚未/);
 assert.throws(()=>dateOutcome(rules,{...arg,balance:2999},never),/不足/);
 for(const [kind,n] of [["lover",10],["spouse",5]])for(let i=0;i<n;i++){
  let draws=0;const out=dateOutcome(rules,{...arg,kind,name:"自分の部屋へ呼ぶ",balance:5000},()=>++draws===1?(i+0.1)/n:0.9);
  assert.equal(Boolean(out.child),i===Math.floor(n/2));assert.equal(draws,out.child?2:1);
  if(out.child){assert.equal(out.child.sex,"f");assert.equal(out.child.bornAt,now-10800);assert.equal(out.child.lastFedAt,now-10800);assert.equal(out.child.height,50);assert.equal(out.child.weight,3);}
 }
});
test("SC-02 ranking lifecycle exact boundaries and separate daily remittance",()=>{
 const c={name:"子",bornAt:now-19*DAY,lastFedAt:now-7*DAY,independent:false,parents:[1,2],total:100};
 assert.equal(childRankingOutcome(rules,c,now),"independence");
 assert.equal(childRankingOutcome(rules,c,now+1),"remove-hunger");
 assert.equal(childRankingOutcome(rules,{...c,name:""},now),"remove-unnamed");
 assert.equal(childRankingOutcome(rules,{...c,independent:true,bornAt:now-40*DAY},now),"retain");
 assert.equal(childRankingOutcome(rules,{...c,independent:true,bornAt:now-41*DAY},now),"remove-age");
 assert.equal(childRemittance(c,1,1000,now),0);
 for(const actor of [1,2])assert.equal(childRemittance({...c,independent:true},actor,1000,now),5000);
 assert.equal(childRemittance({...c,independent:true},3,1000,now),0);
});
test("SC-02 extracted original Perl remittance and education equations",()=>{
 const remit=lib.match(/\$siokuri_kingaku = \(\$job_kihonkyuu \{\$kod_job\} \* \$kono_nenrei\) \+ \(\$kod_yobi4 \* 10\);\s*\$siokuri_kingaku = int \(\$siokuri_kingaku \/ 4\);/)[0];
 const gain=kekkon.match(/\$konoagatta_suuti = int\(\$in\{'par_suuti'\}\/\$kosodatewaruatai\);/)[0];
 const fee=kekkon.match(/\$youikuhi = \$konoagatta_suuti \* \$youikuhiyou;/)[0];
 for(const age of [19,20,40,41])for(const salary of [0,101,5000]){
  const out=Number(execFileSync("perl",["-e",'$kod_job="a";$job_kihonkyuu{"a"}='+salary+';$kono_nenrei='+age+';$kod_yobi4=101;'+remit+'print $siokuri_kingaku;'],{encoding:"utf8"}));
  assert.equal(childRemittance({parents:[1,2],independent:true,bornAt:now-age*DAY,total:101},1,salary,now),out);
 }
 for(const amount of [1,5,10,100]){
  const oracle=execFileSync("perl",["-e",'$in{"par_suuti"}='+amount+';$kosodatewaruatai=1;$youikuhiyou=20000;'+gain+fee+'print "$konoagatta_suuti,$youikuhi";'],{encoding:"utf8"}).split(",").map(Number);
  const out=educationOutcome(rules,{parentStats:stats,childStats:stats,key:"kokugo",amount,balance:2000000,height:50,weight:3});
  assert.deepEqual([out.gain,out.cost],oracle);assert.equal(out.parentStats.kokugo,100-amount);assert.equal(out.childStats.kokugo,100+amount);
 }
 assert.throws(()=>educationOutcome(rules,{parentStats:stats,childStats:stats,key:"kokugo",amount:5,balance:99999,height:50,weight:3}),/不足/);
});
test("SC-02 extracted original Perl food growth across all age boundaries",()=>{
 const block=kekkon.match(/if \(\$kono_nenrei >= 16\)\{\$nenreibetu_kakeritu =0\.8;\}[\s\S]*?\$kod_sintyou_hue = \$nenreibetu_kakeritu \* \$sintyouup ;/)[0].replace("rand(10)","4");
 for(const age of [0,2,3,4,5,9,10,13,14,15,16,18]){
  const script='$kono_nenrei='+age+';$kod_yobi5=50;$kod_yobi6=3;$syo_cal=500;$syo_tairyoku=1;$syo_kenkou=2;$syo_speed=3;$syo_power=4;$syo_wanryoku=5;$syo_kyakuryoku=6;'+block+'print "$kod_yobi5,$kod_yobi6";';
  const [height,weight]=execFileSync("perl",["-e",script],{encoding:"utf8"}).split(",").map(Number);
  const out=feedingOutcome({age,height:50,weight:3,stats,calories:500,physical:[1,2,3,4,5,6],unit:"回"},()=>0.4);
  assert.ok(Math.abs(out.height-height)<1e-10);assert.ok(Math.abs(out.weight-weight)<1e-10);assert.equal(out.consume,1);
 }
});

test("SC-02 actual original Perl child job selection with frozen job catalog",async()=>{
 const {parseLegacyJobs}=await import("../src/engine.mjs");
 const jobs=parseLegacyJobs(src("dat_dir/job.cgi"));
 const sub=kekkon.match(/sub kodomo_ziritu \{[\s\S]*?\n\}/)[0];
 const split=lib.match(/sub job_sprit \{[\s\S]*?\n\}/)[0];
 const bmi=lib.match(/sub check_BMI \{[\s\S]*?\n\}/)[0];
 for(const [sex,height,weight,value] of [["m",50,3,0],["f",165,57,100],["m",180,85,10000],["f",175,65,10000],["",150,40,10000],["m",0,0,0]]){
  const st=Object.fromEntries(FAMILY_STATS.map(k=>[k,value]));
  const fields=["1","child","a","b","",...FAMILY_STATS.map(k=>st[k]),"0","0","","0",String(height),String(weight),"0","0","",sex];
  const code=split+bmi+sub+'sub error {die $_[0]} sub lock {} sub unlock {} sub news_kiroku {} $kodomo_seibetu="yes";$kod_yobi5='+height+';$kod_yobi6='+weight+';kodomo_ziritu("'+fields.join("<>")+'");print $return_job;';
  const expected=execFileSync("perl",["-e",code],{encoding:"utf8",cwd:new URL("../../",import.meta.url)});
  assert.equal(independentJob(rules,{sex,height,weight,stats:st},jobs),expected);
 }
});

test("SC-02 original feeding write reads unset now_time; actual server age is a documented correction",()=>{
 const ageExpression=kekkon.match(/\$kono_nenrei = int \(\(\$now_time - \$kod_yobi1\)\/\(60\*60\*24\)\);/)[0];
 const timeGet=lib.match(/sub time_get \{[\s\S]*?\n\}/)[0];
 assert.doesNotMatch(timeGet,/\$now_time\s*=/);
 const result=execFileSync("perl",["-e",timeGet+'$kod_yobi1=time-16*86400;time_get();'+ageExpression+'print "$kono_nenrei";'],{encoding:"utf8"});
 assert.ok(Number(result)<0);
 assert.match(kekkon,/\$now_time\s*=\s*time;/);
});
