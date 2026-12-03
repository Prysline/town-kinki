// Dining HTTP handler; snapshot, clock and original mutateCharacter transaction remain authoritative.
import {eatMeal} from "../dining.mjs";
import {recoverEnergy} from "../engine.mjs";
import {calendarDay} from "../training.mjs";
import {ensureDiningRotation,takeDiningStock} from "../dining-stock.mjs";

export function createDiningRoutes({db,meals,mealsByKey,gameNow,GAME_TIMEZONE,mutateCharacter,snapshot,sendJson,HttpError}){
  function handleMealEat(res,user,data){
      const meal=mealsByKey.get(data.key);
      if (!meal) throw new HttpError(404,"找不到食堂餐點");
      const now=gameNow();
      const result=mutateCharacter(user.id,old=>{
        try {
          // 從原始來源選中的菜單與庫存只能由伺服器認定。
          // 角色扣款與共用庫存扣一份都在 mutateCharacter 的同一筆交易。
          ensureDiningRotation(db,meals,calendarDay(now,GAME_TIMEZONE));
          const eaten=eatMeal(recoverEnergy(old,now),meal,now);
          const remaining=takeDiningStock(db,meal);
          return {...eaten,remaining};
        } catch(error){throw new HttpError(400,error.message);}
      });
      return sendJson(res,200,{...snapshot(user),mealResult:{
        name:result.meal,paid:result.paid,gained:result.gained,
        weightGain:result.weightGain,remaining:result.remaining
      }});
  }
  return {handleMealEat};
}
