// Existing ordinary housing lifecycle; dispatcher retains authentication and bath guard.
// Remodel stays in the dispatcher while the enterprise-specific guard is developed separately.
export function createHousingLifecycleRoutes({db,houseCatalog,buildHouse,sellHouse,renameHouse,gameNow,snapshot,sendJson,HttpError}){
  function handleHouseBuild(res,user,data){
    let result;
    try {
      result = buildHouse(db, houseCatalog, user.id,
        { row: data.row, column: data.column },
        { image: data.image, interiorRank: data.interiorRank, payment: data.payment },gameNow());
    } catch (error) {
      throw new HttpError(400, error.message);
    }
    return sendJson(res, 200, { ...snapshot(user), houseResult: result });
  }
  function handleHouseSell(res,user,data){
    let result;
    try { result = sellHouse(db, houseCatalog, user.id, data.houseId,gameNow()); }
    catch (error) { throw new HttpError(400, error.message); }
    return sendJson(res, 200, { ...snapshot(user), houseSaleResult: result });
  }
  function handleHouseRename(res,user,data){
    try { renameHouse(db, user.id, data.houseId, data.name); }
    catch (error) { throw new HttpError(400, error.message); }
    return sendJson(res, 200, snapshot(user));
  }
  return {handleHouseBuild,handleHouseSell,handleHouseRename};
}
