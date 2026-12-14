// Hospital treatment and insurance purchase keep their original transaction owners.
import {treatAtHospital} from "../health.mjs";
import {hasActiveHealthInsurance,buyHealthInsurance} from "../inventory.mjs";

export function createHealthcareRoutes({db,insuranceItem,gameNow,mutateCharacter,snapshot,sendJson,HttpError}){
  function handleHospitalTreat(res,user){
      const now=gameNow();
      const result=mutateCharacter(user.id,old=>{
        try {return treatAtHospital(old,now,
          hasActiveHealthInsurance(db,user.id,insuranceItem,now));}
        catch(error){throw new HttpError(400,error.message);}
      });
      return sendJson(res,200,{...snapshot(user),hospitalResult:{
        paid:result.paid,previousDisease:result.previousDisease
      }});
  }
  function handleInsuranceBuy(res,user,data){
      let result;
      try {
        result=buyHealthInsurance(db,user.id,insuranceItem,
          data.quantity,data.requestId,gameNow());
      } catch(error) {throw new HttpError(400,error.message);}
      return sendJson(res,200,{...snapshot(user),insuranceResult:result});
  }
  return {handleHospitalTreat,handleInsuranceBuy};
}
