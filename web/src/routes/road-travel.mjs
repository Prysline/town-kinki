// Road travel HTTP adapters; dispatch, authorization and source rules stay unchanged.
import {beginRoadTrip,arriveRoadTrip} from "../road-travel.mjs";

export function createRoadRoutes({db,roadSource,gameNow,snapshot,sendJson,HttpError}){
  function handleRoadStart(res,user,data){
      let roadStartResult;
      try{
        roadStartResult=beginRoadTrip(db,user.id,roadSource,{
          toTownId:data.toTownId,vehicleSourceLine:data.vehicleSourceLine??null,
          byBus:data.byBus??false,requestId:data.requestId,now:gameNow()
        });
      }catch(error){throw new HttpError(400,error.message);}
      return sendJson(res,200,{...snapshot(user),roadStartResult});
  }
  function handleRoadArrive(res,user,data){
      let roadArrivalResult;
      try{roadArrivalResult=arriveRoadTrip(db,user.id,{tripId:data.tripId,now:gameNow()});}
      catch(error){throw new HttpError(400,error.message);}
      return sendJson(res,200,{...snapshot(user),roadArrivalResult});
  }
  return {handleRoadStart,handleRoadArrive};
}
