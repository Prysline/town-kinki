// Preserve the original authenticated dispatcher and Loto6 settlement authority.
export function createLoto6Routes({db,loto6Source,buyLoto6Ticket,loto6Overview,settleLoto6Draw,gameNow,GAME_TIMEZONE,snapshot,sendJson,HttpError}){
  function handleLoto6Buy(res,user,data){
    let loto6TicketResult;
    try{
      loto6TicketResult=buyLoto6Ticket(db,user.id,loto6Source,{
        numbers:data.numbers,random:data.random??false,requestId:data.requestId,
        now:gameNow(),timeZone:GAME_TIMEZONE
      });
    }catch(error){throw new HttpError(400,error.message);}
    return sendJson(res,200,{...snapshot(user),loto6TicketResult});
  }
  function handleLoto6Check(res,user){
    let loto6DrawResult;
    try{
      const now=gameNow();
      if(!loto6Overview(db,user.id,loto6Source,now,GAME_TIMEZONE).available)
        throw new Error("目前城鎮沒有原版遊樂中心");
      loto6DrawResult=settleLoto6Draw(db,loto6Source,{now,timeZone:GAME_TIMEZONE});
    }catch(error){throw new HttpError(400,error.message);}
    return sendJson(res,200,{...snapshot(user),loto6DrawResult});
  }
  return {handleLoto6Buy,handleLoto6Check};
}
