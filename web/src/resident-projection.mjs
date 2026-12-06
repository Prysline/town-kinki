// Resident state projections only: same DB, no clock, mutation or transaction ownership.
export function listOtherTownResidents(db,townId,userId) {
  return db.prepare("SELECT name FROM characters WHERE town_id=? AND user_id<>? ORDER BY name LIMIT 50")
    .all(townId,userId).map(row => row.name);
}

export function projectResidentJob(currentJob,updated) {
  return currentJob ? {
    key:currentJob.key,name:currentJob.name,salary:currentJob.salary,
    payEvery:currentJob.payEvery,
    workProgress:updated.jobWorkCount % currentJob.payEvery,
    worksUntilPayday:currentJob.payEvery-
      (updated.jobWorkCount % currentJob.payEvery)
  } : null;
}
