// AP-05 boundary; the dispatcher still owns auth, POST Origin/body and route order.
export function createOnsenBoundary({db,MODE,GAME_TIMEZONE,TOWNS,gameNow,gameTimeOffset,calendarDay,getCharacter,activeOnsenVisit,onsenOverview,onsenConfig,enterOnsen,leaveOnsen,snapshot,sendJson,HttpError}) {
  function projectActiveOnsenSnapshot(user,now) {
  if(user&&activeOnsenVisit(db,user.id)){
    const character=getCharacter(user.id);
    if(!character)throw Error("入浴角色資料不存在");
    const onsen=onsenOverview(db,user.id,onsenConfig,now);
    return {mode:MODE,gameTimeMs:now,gameTimeZone:GAME_TIMEZONE,
      gameTimeOffsetMs:gameTimeOffset(),
      user:{username:MODE==="solo"?"單機玩家":user.username},
      character,onsen,maxBodyEnergy:onsen.active.entry.maxima.body,
      maxBrainEnergy:onsen.active.entry.maxima.brain,towns:TOWNS};
  }
    return null;
  }

  function handleOnsenEnter(res,user,data) {
      const now=gameNow();
      let result;
      try{result=enterOnsen(db,user.id,onsenConfig,{bathKey:data.bathKey,requestId:data.requestId,
        now,today:calendarDay(now,GAME_TIMEZONE)});}
      catch(error){throw new HttpError(400,error.message);}
      return sendJson(res,200,{...snapshot(user),onsenResult:result});
  }

  function handleOnsenLeave(res,user,data) {
      let result;
      try{result=leaveOnsen(db,user.id,onsenConfig,{visitId:data.visitId,now:gameNow()});}
      catch(error){throw new HttpError(400,error.message);}
      return sendJson(res,200,{...snapshot(user),onsenResult:result});
  }

  function assertBathResidentAction(user,path) {
    if(activeOnsenVisit(db,user.id)&&!["/api/solo/time/advance","/api/solo/character/delete"].includes(path))
      throw new HttpError(409,"目前正在泡溫泉，請先離開浴池");
  }
  return {projectActiveOnsenSnapshot,handleOnsenEnter,handleOnsenLeave,assertBathResidentAction};
}
