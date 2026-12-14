// Called after the original server authentication, Origin and active-bath guards.
export function createSoloTimeRoute({db,MODE,getCharacter,gameNow,getCockroachChallenge,advanceSoloClock,snapshot,sendJson,HttpError}){
  return function handleSoloTime(res,user,data){
    // 伺服器決定快轉步長和遊戲時間；多人、未建角均不能改時鐘。
    if (MODE !== "solo") throw new HttpError(403, "只有單機模式可以快轉時間");
    if (!getCharacter(user.id)) throw new HttpError(409,"請先建立角色");
    const before=gameNow();
    const challenge=getCockroachChallenge(db,user.id,before);
    if (challenge?.status === "active")
      throw new HttpError(409,"限時事件進行中，請先處理或等待結束再快轉");
    let advanced;
    try { advanced=advanceSoloClock(db,data.preset); }
    catch(error){throw new HttpError(400,error.message);}
    return sendJson(res,200,{...snapshot(user),timeAdvance:advanced});
  };
}
