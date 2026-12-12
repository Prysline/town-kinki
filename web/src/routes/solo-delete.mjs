// Dispatch still owns authentication, POST Origin/body and the active-bath exception.
export function createSoloDeleteRoute({db,MODE,deleteSoloCharacter,getSoloUser,snapshot,sendJson,HttpError}){
  return function handleSoloDelete(res,user,data){
      if (MODE !== "solo") throw new HttpError(403, "只有單人模式可以刪除角色");
      // 不接受玩家 ID、帳號名稱或任意 SQL；需重新輸入目前角色名稱，明確確認。
      if (data.confirm !== true)
        throw new HttpError(400, "請先確認已瞭解角色資料將永久刪除");
      let deleted;
      try { deleted=deleteSoloCharacter(db,user.id,data.characterName); }
      catch(error) { throw new HttpError(400,error.message); }
      // 本機自動建立新的專用使用者，但不重建角色；
      // 保留 town_maps 和 solo_clock，回到建角流程。
      return sendJson(res,200,{...snapshot(getSoloUser()),deletion:deleted});
  };
}
