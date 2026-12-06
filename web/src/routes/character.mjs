// Called only after the existing server authentication, Origin and active-bath guards.
const safeCharacterName = str => typeof str === "string" && /^[\p{L}\p{N}_ ]{1,18}$/u.test(str.trim());

export function createCharacterRoute({getCharacter,addCharacter,createCharacterData,gameNow,snapshot,sendJson,HttpError}) {
  return function handleCharacter(res,user,data) {
    if (!safeCharacterName(data.name) || !["male","female","other"].includes(data.gender)) {
      throw new HttpError(400, "角色名稱或性別不符合格式");
    }
    if (getCharacter(user.id)) throw new HttpError(409, "此帳號已有角色");
    let character;
    try { character = createCharacterData(data.name.trim(), data.gender, gameNow(), data.stats); }
    catch (error) { throw new HttpError(400, error.message); }
    addCharacter(user.id, character);
    return sendJson(res, 200, snapshot(user));
  };
}
