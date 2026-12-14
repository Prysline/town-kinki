// Existing dispatcher owns authenticated POST, Origin and bath checks.
export function createMapMutationRoutes({db,MODE,getCharacter,createSoloStarterTown,editTownTile,snapshot,sendJson,HttpError}) {
  function handleMapStarter(res,user) {
      if (MODE !== "solo") throw new HttpError(403, "只有單機模式可以建立試玩街區");
      const character = getCharacter(user.id);
      if (!character) throw new HttpError(409, "請先建立角色");
      let result;
      try { result = createSoloStarterTown(db, character.townId); }
      catch (error) { throw new HttpError(400, error.message); }
      return sendJson(res, 200, {...snapshot(user),mapStarterResult:result});
  }

  function handleMapTile(res,user,data) {
      if (MODE !== "solo") throw new HttpError(403, "多人模式只能由伺服器管理員匯入街區地圖");
      const character = getCharacter(user.id);
      if (!character) throw new HttpError(409, "請先建立角色");
      try { editTownTile(db, character.townId, data.row, data.column, data.symbol); }
      catch (error) { throw new HttpError(400, error.message); }
      return sendJson(res, 200, snapshot(user));
  }
  return {handleMapStarter,handleMapTile};
}
