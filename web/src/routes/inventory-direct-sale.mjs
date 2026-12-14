// Ordinary source-aligned sale only. This route runs after server authentication,
// Origin and active-bath checks. No actor, clock, price, row order or bypass
// may come from the request. Dual-identity confirmation uses a separate route.
import {sellOrdinaryInventoryFormCandidate,listOrdinaryInventorySaleForms,listOrdinaryInventoryConfirmedTargets,sellOrdinaryInventoryConfirmedTargetCandidate} from "../inventory-direct-sale-transaction.mjs";

export function handleInventoryDirectSaleGet({db,user,gameNow,HttpError,searchParams,confirmedTarget=false}){
  if([...searchParams.keys()].length)throw new HttpError(400,"普通出售查詢不接受外部條件");
  try{return {items:(confirmedTarget?listOrdinaryInventoryConfirmedTargets:listOrdinaryInventorySaleForms)(db,user.id,gameNow())};}
  catch(error){throw new HttpError(400,error.message);}
}
const fields=new Set(["itemId","sourceLine","name","category","requestId"]);
const confirmedFields=new Set([...fields,"targetItemId","targetSourceLine","confirm"]);
export function handleInventoryDirectSalePost(path,data,{db,user,gameNow,todayFor,snapshot,HttpError}){
  const confirmedTarget=path==="/api/inventory/direct-sale/confirmed-target";
  if(path!=="/api/inventory/direct-sale"&&!confirmedTarget)return null;
  const allowed=confirmedTarget?confirmedFields:fields;
  if(!data||typeof data!=="object"||Array.isArray(data)||Object.keys(data).some(k=>!allowed.has(k))||
     (confirmedTarget&&data.confirm!==true))
    throw new HttpError(400,"普通出售只接受本人表單身份及請求編號；不同實際目標必須另行明確確認");
  const now=gameNow(),day=todayFor(now);
  let result;
  try{
    const args={itemId:data.itemId,sourceLine:data.sourceLine,name:data.name,category:data.category,
      requestId:data.requestId,now,day};
    result=confirmedTarget?sellOrdinaryInventoryConfirmedTargetCandidate(db,user.id,{
      ...args,targetItemId:data.targetItemId,targetSourceLine:data.targetSourceLine
    }):sellOrdinaryInventoryFormCandidate(db,user.id,args);
  }catch(error){throw new HttpError(400,error.message);}
  // The same post-action resident snapshot/after-save path as other actions.
  // Receipt replays must still return the actor's current state.
  return {...snapshot(user),inventoryDirectSaleResult:result};
}
