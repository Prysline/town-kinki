// Recycle HTTP adapter; the recycle core owns source authority and SQLite transactions.
import {buyFromRecycle,sellToRecycle} from "../recycle.mjs";

export function createRecycleRoutes({db,publicTownMap,gameNow,snapshot,sendJson,HttpError}){
  function handleRecycle(res,user,data,path){
      const now=gameNow();
      const args={requestId:data.requestId,now,
        hasBuilding:(symbol,townId)=>{
          const map=publicTownMap(db,townId,false);
          return map.configured&&map.cells.some(cell=>cell.key===symbol);
        }};
      let outcome;
      try{
        if(path==="/api/recycle/sell")
          outcome=sellToRecycle(db,user.id,{...args,sourceLine:data.sourceLine});
        else outcome=buyFromRecycle(db,user.id,{...args,listingId:data.listingId});
      }catch(error){throw new HttpError(400,error.message);}
      return sendJson(res,200,{...snapshot(user),recycleResult:outcome});
  }
  return {handleRecycle};
}
