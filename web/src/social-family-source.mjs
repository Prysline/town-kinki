// SC-02: frozen town_ini.cgi, dat_dir/love.cgi, kekkon.cgi and town_lib.pl.
// All time inputs are original epoch seconds. No persistence, clock or RNG authority here.
const DAY=86400,HOUR=3600;
export const FAMILY_STATS=Object.freeze("kokugo suugaku rika syakai eigo ongaku bijutu looks tairyoku kenkou speed power wanryoku kyakuryoku love unique etti".split(" "));
const int=(v,label)=>{if(!Number.isSafeInteger(v)||v<0)throw Error("無效"+label);return v;};
const finite=(v,label)=>{if(!Number.isFinite(v))throw Error("無效"+label);return v;};
const sum=a=>a.reduce((n,v)=>n+v,0);
function assignment(source,name){
 const m=source.match(new RegExp("^\\s*\\$"+name+"\\s*=\\s*(?:'([^']*)'|(\\d+))\\s*;","m"));
 if(!m)throw Error("缺少原版設定 "+name);return m[1]??m[2];
}
function number(source,name){const v=assignment(source,name);if(!/^\d+$/.test(v))throw Error("無效原版設定 "+name);return int(Number(v),name);}
export function parseFamilyRules(ini,kekkon,love){
 const n=k=>number(ini,k);
 const rules={enabled:n("renai_system_on")===1,needLove:n("need_love"),sameSex:n("douseiai_per")===1,
  pageSize:n("hyouzi_max_grobal"),maxPartners:n("koibito_seigen"),marriageTotal:n("aijou_kijun"),marriageEach:n("omoide_kijun"),
  loverExpiryDays:n("wakare_limit_koibito"),spouseExpiryDays:n("wakare_limit_haiguu"),
  spouseBirth:n("kodomo_kakuritu1"),loverBirth:n("kodomo_kakuritu2"),careHours:n("kosodate_kankaku"),
  educationFee:n("youikuhiyou"),hungerDays:n("kodomo_sibou_time"),maxAge:n("kodomo_sibou_time2"),
  divisor:number(kekkon,"kosodatewaruatai"),randomSex:assignment(kekkon,"kodomo_seibetu")==="yes"};
 if(!rules.spouseBirth||!rules.loverBirth||!rules.divisor)throw Error("無效原版除數");
 const lines=love.trim().split(/\r?\n/);const header=lines.shift().split("<>");if(header.length!==11||header[0]!=="デート項目")throw Error("無效約會表頭");
 const dates=lines.map(line=>{const a=line.split("<>");if(a.length!==11||a[10]!==""||!a[0]||!a[1]||a.slice(2,10).some(v=>!/^\d+$/.test(v)))throw Error("無效約會列");
  const nums=a.slice(2,10).map((v)=>int(Number(v),"約會數值"));if(!nums[6]||![0,1].includes(nums[7]))throw Error("無效約會間隔或生育旗標");
  return Object.freeze({name:a[0],message:a[1],memories:Object.freeze(nums.slice(0,5)),cost:nums[5],hours:nums[6],birth:nums[7]===1});
 });
 if(new Set(dates.map(d=>d.name)).size!==dates.length)throw Error("重複約會項目");
 return Object.freeze({...rules,dates:Object.freeze(dates)});
}
function memories(a){if(!Array.isArray(a)||a.length!==5)throw Error("無效回憶");return a.map(v=>int(v,"回憶"));}
export function marriageEligible(rules,values){const a=memories(values);return sum(a)>=rules.marriageTotal&&a.every(v=>v>=rules.marriageEach);}
function relationshipKind(kind){if(!["lover","spouse"].includes(kind))throw Error("無效關係");return kind;}
export function coupleExpired(rules,kind,nextDate,now){
 relationshipKind(kind);return int(now,"時間")-int(nextDate,"下次約會")>(kind==="spouse"?rules.spouseExpiryDays:rules.loverExpiryDays)*DAY;
}
function draw(rng,n){const v=rng();if(!Number.isFinite(v)||v<0||v>=1)throw Error("無效亂數");return Math.floor(v*n);}
export function dateOutcome(rules,{kind,values,nextDate,lastActor,actor,now,name,balance},rng){
 relationshipKind(kind);int(now,"時間");int(actor,"角色");if(actor===lastActor)throw Error("下次須由對方邀約");
 if(now<int(nextDate,"下次約會"))throw Error("尚未可約會");
 const item=rules.dates.find(d=>d.name===name);if(!item)throw Error("未知原版約會");
 if(int(balance,"餘額")<item.cost)throw Error("約會費不足");
 const updated=memories(values).map((v,i)=>int(v+item.memories[i],"回憶"));
 let child=null;
 if(item.birth){const n=kind==="spouse"?rules.spouseBirth:rules.loverBirth;
  if(draw(rng,n)===Math.floor(n/2)){
   const at=int(now-rules.careHours*HOUR,"初始子女時間");
   child={name:"",sex:rules.randomSex?(draw(rng,2)===0?"m":"f"):"",bornAt:at,lastCareAt:at,lastFedAt:at,height:50,weight:3,stats:Object.fromEntries(FAMILY_STATS.map(k=>[k,0])),total:0,independent:false};
  }
 }
 return {memories:updated,total:int(sum(updated),"回憶合計"),cost:item.cost,balance:balance-item.cost,nextDate:int(now+item.hours*HOUR,"下次約會"),lastActor:actor,message:item.message,child};
}
export function childAge(bornAt,now){return Math.trunc((int(now,"時間")-int(bornAt,"出生時間"))/DAY);}
export function childRankingOutcome(rules,child,now){
 const age=childAge(child.bornAt,now);
 if(age>rules.maxAge)return "remove-age";
 if(!child.independent){
  if(!child.name&&now-child.bornAt>rules.hungerDays*DAY)return "remove-unnamed";
  if(now-int(child.lastFedAt,"最後餵食")>rules.hungerDays*DAY)return "remove-hunger";
  if(age>=19)return "independence";
 }
 return "retain";
}
// Daily login reads existing independent records; ranking cleanup is a separate original entry.
export function childRemittance(child,actor,baseSalary,now){
 if(!child.independent||!child.parents.includes(actor))return 0;
 return int(Math.trunc((int(baseSalary,"基本薪資")*childAge(child.bornAt,now)+int(child.total,"總能力")*10)/4),"匯款");
}
function allStats(stats){return FAMILY_STATS.map(k=>int(stats[k],k));}
export function childTotal(stats,height,weight){return int(Math.trunc(sum(allStats(stats))*(finite(height,"身高")+finite(weight,"體重"))/50),"總能力");}
export const AMOUNTS=Object.freeze([1,2,3,4,5,10,20,30,40,50,60,70,80,90,100,200,300,400,500,600,700,800,900,1000]);
export function educationOutcome(rules,{parentStats,childStats,key,amount,balance,height,weight}){
 allStats(parentStats);allStats(childStats);
 if(!FAMILY_STATS.includes(key)||!AMOUNTS.includes(amount))throw Error("無效教育選項");
 if(parentStats[key]<amount)throw Error("親方能力不足");
 const gain=Math.trunc(amount/rules.divisor),cost=int(gain*rules.educationFee,"養育費");
 if(int(balance,"餘額")<cost)throw Error("養育費不足");
 const stats={...childStats,[key]:int(childStats[key]+gain,key)};
 return {parentStats:{...parentStats,[key]:parentStats[key]-amount},childStats:stats,gain,cost,balance:balance-cost,total:childTotal(stats,height,weight)};
}
export function feedingMultiplier(age){int(age,"年齡");return age>=16?0.8:age>=14?1:age>=10?1.2:age>=5?1.5:age>=3?2.5:3.5;}
export function feedingOutcome({age,height,weight,stats,calories,physical,unit},rng){
 if(!Array.isArray(physical)||physical.length!==6||!["回","日"].includes(unit))throw Error("無效食物資料");
 const multiplier=feedingMultiplier(age),newWeight=finite(weight+multiplier*finite(calories,"熱量")/1000,"體重");
 const newHeight=finite(height+multiplier*((draw(rng,10)+10)/10)*sum(physical.map(v=>finite(v,"食物能力")))/10,"身高");
 return {height:newHeight,weight:newWeight,total:childTotal(stats,newHeight,newWeight),consume:unit==="回"?1:0};
}

// Original kodomo_ziritu uses integer BMI (not rounded display BMI) and
// stable descending base salary; no job rank/master/experience gate.
export function independentJob(rules,child,jobs){
 allStats(child.stats);
 const height=finite(child.height,"身高"),weight=finite(child.weight,"體重");
 const bmi=height===0?0:Math.trunc(weight/(height/100)/(height/100));
 const sorted=[...jobs].sort((a,b)=>b.salary-a.salary);
 const gender=child.sex==="m"?"male":child.sex==="f"?"female":null;
 const selected=sorted.find(j=>(!rules.randomSex||!gender||!j.gender||j.gender===gender)
  &&bmi>=j.bmiMin&&(!j.bmiMax||bmi<=j.bmiMax)&&height>=j.minHeight
  &&FAMILY_STATS.every(k=>child.stats[k]>=j.requirements[k]))??sorted.at(-1);
 // Perl leaves job_name at the last visited row if all fail.
 return selected?.originalName||"浮浪者";
}
