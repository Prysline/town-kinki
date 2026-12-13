// C League dispatcher adapter; identity, Origin, body parsing and bath guard remain upstream.
export function createCLeagueRoutes({db,getCharacter,cLeagueOverview,trainCLeague,playCLeague,gameNow,calendarDay,GAME_TIMEZONE,snapshot,sendJson,HttpError}){
  function handleCLeagueOpen(res,user,data){
    if(!getCharacter(user.id))throw new HttpError(409,"請先建立居民");
    if(!data||Object.keys(data).some(k=>k!=="requestId")||typeof data.requestId!=="string"||!/^[A-Za-z0-9_-]{1,100}$/.test(data.requestId))
      throw new HttpError(400,"C 聯賽請求格式錯誤");
    const opened=cLeagueOverview(db,user.id,gameNow());
    return sendJson(res,200,{...snapshot(user),cLeagueResult:{season:opened.season}});
  }
  function handleCLeagueMutation(path,res,user,data){
    const now=gameNow(),today=calendarDay(now,GAME_TIMEZONE);
    let cLeagueResult;
    try{cLeagueResult=path.endsWith("/train")?trainCLeague(db,user.id,data,now,today):playCLeague(db,user.id,data,now,today);}
    catch(error){throw new HttpError(400,error.message);}
    return sendJson(res,200,{...snapshot(user),cLeagueResult});
  }
  return {handleCLeagueOpen,handleCLeagueMutation};
}
