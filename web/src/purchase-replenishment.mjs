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
