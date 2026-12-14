// Frozen basic.cgi L5/7, item_do L2586–2608; town_lib.pl::syouhin_sprit f31.
// Pure projection of the direct-sale branch, not recycle or player-shop resale.
// UI reachability, row selection, ownership, cleanup, cash and receipts belong
// to the transaction adapter. In particular a forged expired-day POST is not
// a positive-durability inventory option.
export const DIRECT_SALE_WAIT_SECONDS=60;
export const DIRECT_SALE_MAX=100000000;
const valid=n=>Number.isSafeInteger(n)&&n>=0;
export function projectDirectSale({now,purchasedAt,lastUsedAt,intervalMinutes,durability,unit,unitPrice}){
  if(![now,purchasedAt,lastUsedAt,intervalMinutes,durability,unitPrice].every(valid)||
     !["回","日"].includes(unit))throw Error("無效原版出售欄位");
  const age=BigInt(now)-BigInt(purchasedAt);
  const remaining=unit==="日"?durability-Math.trunc((now-purchasedAt)/86400):durability;
  if(age<BigInt(DIRECT_SALE_WAIT_SECONDS))return {status:"purchase-wait",remaining,price:null};
  if(BigInt(lastUsedAt)+BigInt(intervalMinutes)*60n>BigInt(now))return {status:"item-cooldown",remaining,price:null};
  const gross=BigInt(unitPrice)*BigInt(remaining);
  const price= gross>BigInt(DIRECT_SALE_MAX)?DIRECT_SALE_MAX:Number(gross);
  if(!Number.isSafeInteger(price))throw Error("原版出售結果超出安全整數範圍");
  return {status:"sold",remaining,price};
}


// Frozen item_do scans the stored list, not a client-selected row ID.
// Raw POST projection only: UI visibility and Web ownership are separate.
// A purchase-wait message is soft and scanning continues; an item cooldown
// is a hard error and blocks later rows. The order supplied is significant.
export function resolveDirectSaleSelection({rows,name,category,now}){
  if(!Array.isArray(rows)||typeof name!=="string"||!name||
     typeof category!=="string"||!category||!valid(now))throw Error("無效原版出售選擇");
  const waits=[];
  if(category==="ギフト")return {status:"not-found",waits,index:null,price:null};
  for(const [index,row] of rows.entries()){
    if(row.name!==name||row.category!==category)continue;
    const result=projectDirectSale({...row,now});
    if(row.durability<=0&&BigInt(row.lastUsedAt)+BigInt(row.intervalMinutes)*60n<BigInt(now))continue;
    if(result.status==="purchase-wait"){waits.push(index);continue;}
    return {...result,waits,index};
  }
  return {status:waits.length?"purchase-wait":"not-found",waits,index:null,price:null};
}


// Frozen basic.cgi L17–24: oyatu_kisei=no, botangata=yes, nijyu_ok=no.
// Input must be the complete classified ordinary-row list, not a filtered
// saleable list. Seconds (not Web milliseconds); meal deadline is explicit.
// This projects FORM reachability only, not item_do's selected row or a sale.
export function projectFrozenDirectSaleForms({rows,now,mealCooldownUntil}={}){
  if(!Array.isArray(rows)||!valid(now)||!valid(mealCooldownUntil))
    throw Error("無效原版出售表單資料");
  for(const row of rows){
    if(!row||typeof row.name!=="string"||!row.name||
       typeof row.category!=="string"||!row.category||
       ![row.purchasedAt,row.lastUsedAt,row.intervalMinutes,row.durability].every(valid)||
       !["回","日"].includes(row.unit))throw Error("無效原版出售表單欄位");
  }
  const expired=row=>row.unit==="日"&&
    row.durability-Math.trunc((now-row.purchasedAt)/86400)<=0;
  const cooling=row=>BigInt(row.lastUsedAt)+BigInt(row.intervalMinutes)*60n>BigInt(now);
  // The original first pass includes exhausted-but-cooling non-gift rows
  // and does not restrict the name match to the displayed row's category.
  const blockedNames=new Set(rows.filter(row=>row.category!=="ギフト"&&
    !expired(row)&&cooling(row)).map(row=>row.name));
  return rows.map(row=>{
    if(row.category==="ギフト"||expired(row)||row.durability<=0)
      return {useForm:false,saleForm:false};
    const mealBlocked=["食料品","ファーストフード"].includes(row.category)&&now<mealCooldownUntil;
    const useForm=!blockedNames.has(row.name)&&!mealBlocked;
    const saleForm=useForm&&BigInt(now)-BigInt(row.purchasedAt)>=BigInt(DIRECT_SALE_WAIT_SECONDS);
    return {useForm,saleForm};
  });
}
