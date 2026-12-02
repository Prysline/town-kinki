// Equipment HTTP adapter: preserve original dispatch, actor, map guard and response order.
import {buyEquipment,equipEquipment,sellEquipment,forgeEquipment} from "../equipment.mjs";

export function createEquipmentRoutes({db,equipmentCatalog,publicTownMap,gameNow,snapshot,sendJson,HttpError}){
  function handleEquipment(res,user,data,path){
      const now=gameNow();
      const guards={now,requestId:data.requestId,hasBuilding:(symbol,townId)=>{
        const map=publicTownMap(db,townId,false);
        return map.configured&&map.cells.some(cell=>cell.key===symbol);
      }};
      let result;
      try{
        if(path === "/api/equipment/buy")
          result=buyEquipment(db,user.id,equipmentCatalog,{...guards,sku:data.sku});
        else if(path === "/api/equipment/equip")
          result=equipEquipment(db,user.id,{...guards,itemId:data.itemId});
        else if(path === "/api/equipment/sell")
          result=sellEquipment(db,user.id,equipmentCatalog,{...guards,itemId:data.itemId});
        else result=forgeEquipment(db,user.id,{
          ...guards,itemId:data.itemId,powerUp:data.powerUp,usesUp:data.usesUp
        });
      }catch(error){throw new HttpError(400,error.message);}
      return sendJson(res,200,{...snapshot(user),equipmentResult:result});
  }
  return {handleEquipment};
}
