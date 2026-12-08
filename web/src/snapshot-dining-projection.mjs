// Preserve the original snapshot's meal projection, not stock rotation or mutation.
export function projectSnapshotDining({hungerStatus,physiqueStatus,MEAL_COOLDOWN_MS},updated,now,today,dailyMeals){
  return {
    hunger: updated ? hungerStatus(updated.lastMealAt,now) : null,
    physique: updated ? physiqueStatus(updated.height,updated.weight) : null,
    mealCooldownMs: updated && updated.lastMealAt ?
      Math.max(0,MEAL_COOLDOWN_MS-(now-updated.lastMealAt)) : 0,
    mealMenuDay: updated ? today : null,
    meals: updated ? dailyMeals.map(meal=>({
      key:meal.key,name:meal.name,menu:meal.menu,
      price:meal.price,calories:meal.calories,gains:meal.gains,
      stock:meal.stock,
      reason:meal.stock<=0 ? "今日已售完" :
        updated.lastMealAt && now-updated.lastMealAt<MEAL_COOLDOWN_MS
          ? "用餐後需間隔 60 分鐘" :
          updated.money<meal.price ? "現金不足" : null
    })) : [],
  };
}
