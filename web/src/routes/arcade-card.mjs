// Keep the existing authenticated dispatcher and the original card-game domain authorities.
export function createArcadeCardRoutes({db,arcadeHighLowSource,arcadeDonutsSource,playArcadeHighLow,playArcadeDonut,gameNow,snapshot,sendJson,HttpError}){
  function handleArcadeHighLow(res,user,data){
    let arcadeHighLowResult;
    try{
      arcadeHighLowResult=playArcadeHighLow(db,user.id,arcadeHighLowSource,{
        guess:data.guess,requestId:data.requestId,now:gameNow()
      });
    }catch(error){throw new HttpError(400,error.message);}
    return sendJson(res,200,{...snapshot(user),arcadeHighLowResult});
  }
  function handleArcadeDonut(res,user,data){
    let arcadeDonutResult;
    try{
      arcadeDonutResult=playArcadeDonut(db,user.id,arcadeDonutsSource,{
        mode:data.mode,requestId:data.requestId,now:gameNow()
      });
    }catch(error){throw new HttpError(400,error.message);}
    return sendJson(res,200,{...snapshot(user),arcadeDonutResult});
  }
  return {handleArcadeHighLow,handleArcadeDonut};
}
