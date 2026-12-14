// Projection only: resident settlement and daily event RNG stay in their original caller.
export function projectSnapshotResidentHealth({db,conditionWithIllness,deriveCondition,maxBodyEnergy,maxBrainEnergy,healthStatus,listCharacterEvents},user,updated,now){
  return {
    condition: updated ? conditionWithIllness(deriveCondition(updated,
      maxBodyEnergy(updated.stats),maxBrainEnergy(updated.stats),now),updated) : null,
    health: updated ? healthStatus(updated) : null,
    healthEvents: updated ? listCharacterEvents(db,user.id) : [],
  };
}
