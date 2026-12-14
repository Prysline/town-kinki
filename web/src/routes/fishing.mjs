// Preserve the original HTTP operation and snapshot order; authorization stays in server.mjs.
import {buyFishingBait,castFishing,sellFishingCatch} from "../fishing.mjs";
import {calendarDay} from "../training.mjs";

export function createFishingRoutes({db,fishingCatalog,gameNow,GAME_TIMEZONE,snapshot,sendJson,HttpError}){
  function handleFishing(path,res,user,data){
      let fishingResult;
      const now=gameNow();
      try{
        if(path==="/api/fishing/bait/buy")
          fishingResult=buyFishingBait(db,user.id,fishingCatalog,{
            sku:data.sku,requestId:data.requestId,
            now,day:calendarDay(now,GAME_TIMEZONE)
          });
        else if(path==="/api/fishing/cast")
          fishingResult=castFishing(db,user.id,fishingCatalog,{
            sourceLine:data.sourceLine,requestId:data.requestId,now
          });
        else fishingResult=sellFishingCatch(db,user.id,{
          sourceLine:data.sourceLine,requestId:data.requestId,now
        });
      }catch(error){throw new HttpError(400,error.message);}
      return sendJson(res,200,{...snapshot(user),fishingResult});
  }
  return {handleFishing};
}
