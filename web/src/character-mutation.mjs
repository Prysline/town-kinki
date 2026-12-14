// One synchronous transaction owner; caller provides the existing SQLite and actor store.
export function createCharacterMutator({db,getCharacter,saveCharacter,recoverEnergy,gameNow,HttpError}) {
  function mutateCharacter(userId, callback, afterSave, energyContext="resident") {
    db.exec("BEGIN IMMEDIATE");
    try {
      const old = getCharacter(userId);
      if (!old) throw new HttpError(409, "請先建立角色");
      const result = callback(recoverEnergy(old,gameNow(),energyContext));
      saveCharacter(userId, result.character);
      afterSave?.();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  return mutateCharacter;
}
