// Station HTTP adapter; original guard, mutation and snapshot order retained.
import {travelByTrain} from "../transport.mjs";

export function createStationRoutes({db,roadSource,roadOverview,gameNow,mutateCharacter,snapshot,sendJson,HttpError}){
  function handleStationMove(res,user,data){
      if(roadOverview(db,user.id,roadSource,gameNow()).pending)
        throw new HttpError(400,"公路旅程尚未抵達，不可同時搭乘電車");
      let journey;
      try {
        // mutateCharacter 開啟 BEGIN IMMEDIATE；從伺服器存檔中的 townId
        // 計算原版票價、檢查現金並同筆更新所在地與餘額。
        journey=mutateCharacter(user.id,old=>travelByTrain(old,data.townId));
      }catch(error){throw new HttpError(400,error.message);}
      return sendJson(res,200,{...snapshot(user),travelResult:{
        fromTownId:journey.fromTownId,toTownId:journey.toTownId,fare:journey.fare
      }});
  }
  return {handleStationMove};
}
