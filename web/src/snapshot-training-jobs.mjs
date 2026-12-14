// Projection only: keep the caller's already-settled character, time, card list and original rule functions.
export function projectSnapshotTrainingJobs({WORK_COOLDOWN_MS,trainingAvailability,jobEligibility},updated,now,today,classroomCreditCards,trainingLessons,jobs){
  return {
    workCooldownMs: updated ? (updated.lastWorkAt === 0 ? 0 : Math.max(0, WORK_COOLDOWN_MS - (now - updated.lastWorkAt))) : 0,
    schoolRemainingToday: updated ? updated.lastSchoolDay === today : false,
    gymCooldownMs: updated ? Math.max(0, updated.gymReadyAt - now) : 0,
    classroomCooldownMs: updated ? Math.max(0, (updated.classroomReadyAt??0) - now) : 0,
    classroomCreditCards,
    trainingLessons: updated ? trainingLessons.map(lesson => {
      const cashReason=trainingAvailability(updated,lesson,now,today);
      const creditReason=classroomCreditCards.length?
        trainingAvailability(updated,lesson,now,today,"credit"):"沒有有效且屬於本人的原版信用卡";
      return {
        key:lesson.key,type:lesson.type,name:lesson.name,
        price:lesson.price,energyCost:lesson.energyCost,
        bodyCost:lesson.bodyCost,brainCost:lesson.brainCost,
        weightLoss:lesson.weightLoss,gains:lesson.gains,
        cooldownMs:lesson.cooldownMs,
        cashReason,creditReason,
        reason:cashReason&&classroomCreditCards.length&&creditReason===null?null:cashReason
      };
    }) : [],
    jobs: updated ? jobs.map(job => ({
      key: job.key, name: job.name, originalName: job.originalName,
      translated: job.translated, rank: job.rank,
      requirements: job.requirements, bmiMin: job.bmiMin, bmiMax: job.bmiMax,
      gender: job.gender, minHeight: job.minHeight,
      salary: job.salary, payEvery: job.payEvery, bonusRate: job.bonusRate,
      raiseRate: job.raiseRate, bodyCost: job.bodyCost,
      brainCost: job.brainCost, previousJob: job.previousJob,
      reason: jobEligibility(updated, job)
    })) : []
  };
}
