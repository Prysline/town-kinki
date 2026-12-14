import {characterFromRow} from "./character-row.mjs";

// The caller owns the existing database and transaction; no schema, clock or transaction here.
export function createCharacterStore(db) {
  function getCharacter(userId) {
    return characterFromRow(db.prepare("SELECT * FROM characters WHERE user_id=?").get(userId));
  }

  function saveCharacter(userId, c) {
    db.prepare("UPDATE characters SET town_id=?,money=?,bank=?,body_energy=?,brain_energy=?,recovered_at=?,job_id=?,work_progress=?,last_work_at=?,work_count=?,height=?,bmi=?,stats_json=?,weight=?,job_experience=?,job_work_count=?,mastered_job=?,last_school_day=?,last_gym_at=?,gym_ready_at=?,last_meal_at=?,health_index=?,last_health_day=?,last_event_day=?,classroom_ready_at=?,salary_payment=? WHERE user_id=?")
      .run(c.townId, c.money, c.bank, c.bodyEnergy, c.brainEnergy, c.recoveredAt,
        c.jobId, c.workProgress, c.lastWorkAt, c.workCount, c.height, c.bmi,
        JSON.stringify(c.stats), c.weight, c.jobExperience, c.jobWorkCount, c.masteredJob,
        c.lastSchoolDay, c.lastGymAt, c.gymReadyAt, c.lastMealAt ?? 0,
        c.healthIndex ?? 50,c.lastHealthDay ?? "",c.lastEventDay ?? "",c.classroomReadyAt ?? 0,c.salaryPayment??"cash",userId);
  }

  function addCharacter(userId, c) {
    db.prepare("INSERT INTO characters(user_id,name,gender,town_id,money,bank,body_energy,brain_energy,recovered_at,job_id,work_progress,last_work_at,work_count,height,bmi,stats_json,weight,job_experience,job_work_count,mastered_job,last_school_day,last_gym_at,gym_ready_at,created_at,last_meal_at,health_index,last_health_day,last_event_day) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(userId,c.name,c.gender,c.townId,c.money,c.bank,c.bodyEnergy,c.brainEnergy,
        c.recoveredAt,c.jobId,c.workProgress,c.lastWorkAt,c.workCount,c.height,
        c.bmi,JSON.stringify(c.stats),c.weight,c.jobExperience,c.jobWorkCount,c.masteredJob,
        c.lastSchoolDay,c.lastGymAt,c.gymReadyAt,c.recoveredAt,c.lastMealAt ?? 0,
        c.healthIndex ?? 50,c.lastHealthDay ?? "",c.lastEventDay ?? "");
  }
  return {getCharacter,saveCharacter,addCharacter};
}
