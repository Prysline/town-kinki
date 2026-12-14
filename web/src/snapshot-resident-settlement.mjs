// Stateful resident settlement: called after the active-bath early return, before market rotation.
// Keep each existing service's transaction ownership; this is not a new transaction boundary.
export function settleSnapshotResident({db,getCharacter,saveCharacter,settleBankInterest,recoverEnergy,settleDailyHealth,maxBodyEnergy,maxBrainEnergy,settleDailyIllnessEvent,MODE},user,today,now) {
  if (user) settleBankInterest(db,user.id,today,now);
  const character = user ? getCharacter(user.id) : null;
  let updated = character ? recoverEnergy(character, now) : null;
  if (updated) {
    updated = settleDailyHealth(updated,today,maxBodyEnergy(updated.stats),
      maxBrainEnergy(updated.stats),now).character;
    // 舊 Web 存檔可能高於更正後的一般上限，即使未滿十秒也須保存夾限結果。
    if (updated.bodyEnergy !== character.bodyEnergy || updated.brainEnergy !== character.brainEnergy ||
        updated.recoveredAt !== character.recoveredAt ||
        updated.lastHealthDay !== character.lastHealthDay ||
        updated.healthIndex !== character.healthIndex) saveCharacter(user.id,updated);
    // 原版 event_happen 會在主畫面隨機抽取，Web 每日只抽一次。
    if ((updated.lastEventDay??"")<today) {
      settleDailyIllnessEvent(db,user.id,today,now,Math.random,MODE);
      updated = getCharacter(user.id);
    }
  }
  return updated;
}
