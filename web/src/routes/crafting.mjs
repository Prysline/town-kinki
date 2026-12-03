// HTTP adapter only; the original authorization and dispatch remain in server.mjs.
import {craftItem} from "../crafting.mjs";

export function createCraftingRoutes({db,craftingCatalog,gameNow,snapshot,sendJson,HttpError}){
  function handleCraftingMake(res,user,data){
      let craftingResult;
      try{
        craftingResult=craftItem(db,user.id,craftingCatalog,{
          recipeKey:data.recipeKey,quantity:data.quantity,
          requestId:data.requestId,now:gameNow()
        });
      }catch(error){throw new HttpError(400,error.message);}
      return sendJson(res,200,{...snapshot(user),craftingResult});
  }
  return {handleCraftingMake};
}
