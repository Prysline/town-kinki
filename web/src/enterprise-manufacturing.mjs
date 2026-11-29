// kaishiya.pl::kaishiya / seizou. Source projection, not a production write.
import {STAT_KEYS} from "./engine.mjs";
const nat=n=>{if(!Number.isSafeInteger(n)||n<0)throw Error("製造數值超出安全整數範圍");return n;};
export function manufacturingMaterials(employees){
 if(!Array.isArray(employees)||!employees.length)throw Error("沒有股份有限公司員工");
 const stats=Object.fromEntries(STAT_KEYS.map(k=>[k,0]));
 let foodTenths=0;
 for(const e of employees){
  for(const k of STAT_KEYS)stats[k]=Math.max(stats[k],Math.floor(nat(e.stats[k])/10));
  foodTenths=nat(foodTenths+nat(e.foodTenths??0));
 }
 return {stats,foodTenths,durabilityBase:employees.length};
}
function field(input,available,cap){
 // Blank and explicit zero are distinct in the Perl form. Clamp to the
 // confirmed maximum before computing the quotient (including blank defaults).
 if(input===undefined||input===null||input===""){
  const value=Math.min(available,cap);
  return {value,factor:value?Math.floor(available/value):0};
 }
 const value=Math.min(nat(input),available,cap);
 return {value,factor:value?Math.floor(available/value):available};
}
export function quoteManufacturing(materials,input={},assets){
 nat(assets);
 const values={},factors={};
 for(const k of STAT_KEYS){
  const f=field(input.stats?.[k],nat(materials.stats[k]),500);
  values[k]=f.value;factors[k]=f.factor;
 }
 // Integer tenths avoid floating point errors in original 0.1 food increments.
 const calories=field(input.calorieTenths,nat(materials.foodTenths),999990);
 // The original explicit zero food branch uses maxsyoku in whole calories.
 const foodFactor=calories.value?calories.factor:
  input.calorieTenths===0?materials.foodTenths/10:0;
 let multiplier=1000;
 for(const n of [...Object.values(factors),foodFactor])if(n&&multiplier>=n)multiplier=n;
 if(multiplier===1000)multiplier=1;
 const maxTenths=nat(nat(materials.durabilityBase)*Math.round(multiplier*10));
 if(maxTenths%10)throw Error("原版分數耐久上限尚無安全整數契約");
 const maximum=nat(maxTenths/10);
 if(!maximum)throw Error("無有效員工耐久上限");
 const requestedStock=nat(input.stock??0),requestedDurability=nat(input.durability??0);
 let stock,durability;
 if(!requestedStock||!requestedDurability){stock=1;durability=maximum;}
 else if(requestedStock>maximum){stock=maximum;durability=1;}
 else if(requestedDurability>maximum){stock=1;durability=maximum;}
 else if(requestedStock-1>maximum-requestedDurability){stock=1;durability=requestedDurability;}
 else{stock=requestedStock;durability=requestedDurability;}
 const price=Math.min(nat(input.price??0)||nat(maximum*1000),assets);
 return {stats:values,calories:calories.value/10,calorieTenths:calories.value,factors,foodFactor,multiplier,maximum,stock,durability,price,
  intervalMinutes:nat(input.intervalMinutes??0)||10,bodyCost:nat(input.bodyCost??0),brainCost:nat(input.brainCost??0)};
}

// Original seizou: one numbered 33-field product with category from omise_ini.
export function manufacturingFields(quote,{category,name,comment,sequence,now}){
 nat(sequence);nat(now);
 const fields=Array(33).fill("");
 fields[0]=category;fields[1]=name+" "+sequence;
 const indices=[2,3,4,5,6,7,8,10,11,12,13,14,15,16,18,19,20];
 STAT_KEYS.forEach((k,i)=>{fields[indices[i]]=String(quote.stats[k]);});
 fields[9]="無";fields[17]=String(quote.price);fields[21]=String(quote.durability);
 fields[22]="回";fields[23]=String(quote.intervalMinutes);fields[24]=String(quote.stock);
 fields[25]=String(quote.calories);fields[26]="";fields[27]=String(quote.bodyCost);
 fields[28]=String(quote.brainCost);fields[29]=comment;fields[30]=String(Math.floor(now/1000));
 return fields;
}
