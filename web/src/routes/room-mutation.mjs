// Ordinary room mutations; authentication, bath and any enterprise guard stay in dispatcher.
export function createRoomMutationRoutes({db,setRoomSlots,addRoomPost,deleteRoomPost,gameNow,snapshot,sendJson,HttpError}){
  function handleRoomConfig(res,user,data){
    let result;
    try { result = setRoomSlots(db, user.id, data.houseId, data.slots, gameNow()); }
    catch (error) { throw new HttpError(400, error.message); }
    return sendJson(res, 200, { ...snapshot(user), roomResult: result });
  }
  function handleRoomPost(res,user,data){
    let result;
    try { result = addRoomPost(db, user.id, data.houseId, data.slotIndex, data.body, gameNow()); }
    catch (error) { throw new HttpError(400, error.message); }
    return sendJson(res, 200, { ...snapshot(user), roomResult: result });
  }
  function handleRoomDelete(res,user,data){
    let result;
    try { result = deleteRoomPost(db, user.id, data.houseId, data.postId); }
    catch (error) { throw new HttpError(400, error.message); }
    return sendJson(res, 200, { ...snapshot(user), roomResult: result });
  }
  return {handleRoomConfig,handleRoomPost,handleRoomDelete};
}
