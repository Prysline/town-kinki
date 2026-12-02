// Retail and vending share the original HTTP purchase adapter.
import {buyRetailItem} from "../retail.mjs";
import {VENDING_SHOP} from "../vending.mjs";
import {calendarDay} from "../training.mjs";

export function createRetailRoutes({db,retailCatalog,vendingCatalog,GAME_TIMEZONE,publicTownMap,gameNow,snapshot,sendJson,HttpError}){
  function handleRetailBuy(res,user,data){
      const now=gameNow();
      let bought;
      try{
        bought=buyRetailItem(db,user.id,data.shop===VENDING_SHOP?vendingCatalog:retailCatalog,{
          shop:data.shop,sku:data.sku,requestId:data.requestId,
          quantity:data.quantity??1,payment:data.payment??"cash",
          cardSourceLine:data.cardSourceLine,
          now,day:calendarDay(now,GAME_TIMEZONE),timeZone:GAME_TIMEZONE,
          hasBuilding:(symbol,townId)=>{
            const map=publicTownMap(db,townId,false);
            return map.configured&&map.cells.some(cell=>cell.key===symbol);
          }
        });
      }catch(error){throw new HttpError(400,error.message);}
      return sendJson(res,200,{...snapshot(user),retailResult:bought});
  }
  return {handleRetailBuy};
}
