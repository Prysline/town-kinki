// Thin HTTP bank adapter. All interest, tax, ledger and transaction ownership stays in banking.mjs.
import {calendarDay} from "../training.mjs";
import {bankOperation,transferToPlayer,borrowBankLoan,payoffBankLoan} from "../banking.mjs";

export function createBankRoutes({db,MODE,GAME_TIMEZONE,gameNow,getCharacter,jobsByKey,snapshot,sendJson,HttpError}){
  function handleBank(path,res,user,data){
      const now=gameNow();
      const today = calendarDay(now,GAME_TIMEZONE);
      let result;
      try {
        if (path === "/api/bank") {
          result = bankOperation(db,user.id,data.action,data.amount,today,now);
        } else {
          const action = data.action === "deposit" ? "termDeposit" :
            data.action === "cancel" ? "termCancel" : data.action;
          result = bankOperation(db,user.id,action,
            action === "termCancel" ? data.amount : data.units,today,now);
        }
      } catch (error) { throw new HttpError(400,error.message); }
      return sendJson(res, 200, { ...snapshot(user), bankResult: result });
  }
  function handleTransfer(res,user,data){
      if (MODE !== "multi") throw new HttpError(403,"單機模式無法轉帳給其他玩家");
      let result;
      try {
        result = transferToPlayer(db,user.id,data.recipientName,data.amount,
          calendarDay(gameNow(),GAME_TIMEZONE),data.requestId);
      } catch(error) { throw new HttpError(400,error.message); }
      return sendJson(res,200,{ ...snapshot(user),transferResult:result });
  }
  function handleLoan(path,res,user,data){
      const now=gameNow();
      const today = calendarDay(now,GAME_TIMEZONE);
      let result;
      try {
        if (path === "/api/bank/loan/borrow") {
          const character = getCharacter(user.id);
          if (!character) throw new Error("請先建立角色");
          const job = jobsByKey.get(character.jobId);
          result = borrowBankLoan(db,user.id,job,data.payments,today,now);
        } else {
          result = payoffBankLoan(db,user.id,today,now);
        }
      } catch (error) { throw new HttpError(400,error.message); }
      return sendJson(res,200,{ ...snapshot(user),loanResult:result });
  }
  return {handleBank,handleTransfer,handleLoan};
}
