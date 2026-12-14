// Current Web SQLite row projection only; no database, clock or transaction ownership.
export function characterFromRow(row) {
  if (!row) return null;
  return {
    name: row.name, gender: row.gender, townId: row.town_id,
    money: row.money, bank: row.bank, bodyEnergy: row.body_energy,
    brainEnergy: row.brain_energy, recoveredAt: row.recovered_at,
    jobId: row.job_id, salaryPayment:row.salary_payment, workProgress: row.work_progress,
    lastWorkAt: row.last_work_at, workCount: row.work_count,
    height: row.height, weight: row.weight, bmi: row.bmi,
    jobExperience: row.job_experience, jobWorkCount: row.job_work_count,
    masteredJob: row.mastered_job, stats: JSON.parse(row.stats_json),
    lastSchoolDay: row.last_school_day, lastGymAt: row.last_gym_at,
    gymReadyAt: row.gym_ready_at, classroomReadyAt:row.classroom_ready_at,
    lastMealAt: row.last_meal_at,
    healthIndex: row.health_index, lastHealthDay: row.last_health_day,
    lastEventDay: row.last_event_day,
    kpoint: row.kpoint
  };
}
