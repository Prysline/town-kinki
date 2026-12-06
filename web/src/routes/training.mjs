// Training HTTP adapter: keep the character transaction and bank settlement owners.
import {calendarDay,performTraining} from "../training.mjs";
import {requireClassroomCreditCard} from "../legacy-credit.mjs";
import {settleBankInterest,settleActorBankInterestInTransaction,recordBankEntry,refreshBankTaxSnapshot} from "../banking.mjs";

export function createTrainingRoutes({db,trainingByKey,GAME_TIMEZONE,gameNow,mutateCharacter,snapshot,sendJson,HttpError}){
  function handleTrain(res,user,data){
      const lesson=trainingByKey.get(data.key);
      if(!lesson)throw new HttpError(404,"找不到訓練課程");
      const payment=data.payment??"cash";
      if(!["cash","credit"].includes(payment))
        throw new HttpError(400,"此課程不支援指定付款方式");
      const now=gameNow();
      const today=calendarDay(now,GAME_TIMEZONE);
      let result;
      try{
        if(payment==="credit"){
          // 在任何銀行異動前先驗證本人原版卡片、購買日與剩餘有效天數。
          requireClassroomCreditCard(db,user.id,data.sourceLine,now);
          // 與現有銀行交易一致，先就舊餘額完成當天利息結算。
          settleBankInterest(db,user.id,today,now);
        }
        result=mutateCharacter(user.id,old=>{
          if(payment==="credit")requireClassroomCreditCard(db,user.id,data.sourceLine,now);
          const trained=performTraining(old,lesson,now,today,payment);
          if(payment==="credit")
            // 帳簿和角色餘額一起在 mutateCharacter 的 SQLite 交易內寫入。
            recordBankEntry(db,user.id,"ordinary",
              ({school:"學校",gym:"健身房",classroom:"教室"})[lesson.type]+"信用付款（受講料）",
              lesson.price,0,trained.character.bank,now);
          return trained;
        },()=>{
          // Cash training returns to the resident view after deducting the lesson fee.
          // Settle the previous saved tax base before advancing it, inside the
          // character transaction. Credit retains its existing pre-payment settlement.
          if(payment==="cash")settleActorBankInterestInTransaction(db,user.id,today,now);
          refreshBankTaxSnapshot(db,user.id,today);
        });
      }catch(error){throw new HttpError(400,error.message);}
      return sendJson(res,200,{...snapshot(user),trainingResult:{
        name:result.lesson,gained:result.gained,paid:result.paid,
        weightLoss:result.weightLoss,payment:result.payment
      }});
  }
  return {handleTrain};
}
