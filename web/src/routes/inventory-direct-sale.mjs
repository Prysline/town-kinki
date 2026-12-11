// Ordinary source-aligned sale only. This route runs after server authentication,
// Origin and active-bath checks. No actor, clock, price, row order or bypass
// may come from the request; dual-identity confirmation is not public yet.
import {sellOrdinaryInventoryFormCandidate,listOrdinaryInventorySaleForms} from "../inventory-direct-sale-transaction.mjs";

export function handleInventoryDirectSaleGet({db,user,gameNow,HttpError,searchParams}){
  if([...searchParams.keys()].length)throw new HttpError(400,"普通出售查詢不接受外部條件");
  try{return {items:listOrdinaryInventorySaleForms(db,user.id,gameNow())};}
  catch(error){throw new HttpError(400,error.message);}
}
const fields=new Set(["itemId","sourceLine","name","category","requestId"]);
export function handleInventoryDirectSalePost(path,data,{db,user,gameNow,todayFor,snapshot,HttpError}){
  if(path!=="/api/inventory/direct-sale")return null;
  if(!data||typeof data!=="object"||Array.isArray(data)||Object.keys(data).some(k=>!fields.has(k)))
    throw new HttpError(400,"普通出售只接受本人表單身份及請求編號");
  const now=gameNow(),day=todayFor(now);
  let result;
  try{
    result=sellOrdinaryInventoryFormCandidate(db,user.id,{
      itemId:data.itemId,sourceLine:data.sourceLine,name:data.name,category:data.category,
      requestId:data.requestId,now,day
    });
  }catch(error){throw new HttpError(400,error.message);}
  // The same post-action resident snapshot/after-save path as other actions.
  // Receipt replays must still return the actor's current state.
  return {...snapshot(user),inventoryDirectSaleResult:result};
}
