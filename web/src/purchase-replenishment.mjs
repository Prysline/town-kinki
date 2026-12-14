// Frozen command.pl::buy_syouhin L2055–2082 ordinary held-row renewal.
// Caller keeps existing Web quantity/capacity, ownership and special-product guards.
export function ordinaryReplenishedDurability(remaining,added,quantity,unit){
  if(![remaining,added,quantity].every(Number.isSafeInteger)||remaining<0||
     added<=0||quantity<=0||added%quantity!==0)throw new Error("續購耐久格式不正確");
  if(unit==="回")return remaining+added;
  if(unit!=="日")throw new Error("續購耐久單位不正確");
  const perUnit=added/quantity;
  return Math.floor(remaining/perUnit)*perUnit+added+remaining%added;
}

// command.pl L2060–2078: day items check the old number of sets, with the
// same original total-added remainder; count items check the resulting sets.
// The ordinary day rule can legitimately yield more than five sets.
// Caller still validates quantity, stock, payment, and special-item authority.
export function ordinaryReplenishmentAllowed(remaining,added,quantity,unit,limit){
  const next=ordinaryReplenishedDurability(remaining,added,quantity,unit);
  if(!Number.isSafeInteger(limit)||limit<=0||!Number.isSafeInteger(next))return false;
  const perUnit=added/quantity;
  if(unit==="日")return Math.floor(remaining/perUnit)+(remaining%added!==0?1:0)<limit;
  return Math.ceil(next/perUnit)<=limit;
}
