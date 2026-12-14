// Dining menu presentation only; health/event render order and transactional action stay in app.
export function createDiningView({getState,el,text,money,labels,action}){
  function renderDiningMenu(){
    const state=getState();
    const wait=state.mealCooldownMs ?? 0;
    text("meal-status",wait>0 ?
      "距離下次用餐還有 " + Math.ceil(wait/60000) + " 分鐘" :
      "現在可以用餐");
    text("meal-menu-day",(state.mealMenuDay??"—")+" 的菜單（今日供應數量全玩家共用）");
    const list=el("meal-list");
    list.replaceChildren();
    const menu=el("meal-menu").value;
    for(const meal of state.meals??[]) {
      if(meal.menu!==menu) continue;
      const tile=document.createElement("div");
      tile.className="training-tile";
      const title=document.createElement("strong");
      title.textContent=meal.name;
      const desc=document.createElement("p");
      desc.className="small";
      desc.textContent="餐費："+money(meal.price)+"，熱量："+meal.calories+
        "，體重預計增加 "+(meal.calories/1000).toFixed(2)+
        " 公斤，剩餘 "+meal.stock+" 份";
      const gains=document.createElement("p");
      gains.className="small";
      const parts=Object.entries(meal.gains).filter(([,n])=>n>0)
        .map(([key,n])=>(labels[key]||key)+" +"+n);
      gains.textContent=parts.length?parts.join("、"):"不增加能力值";
      const button=document.createElement("button");
      button.type="button";
      button.textContent=meal.reason?"目前無法用餐":"選擇這道餐點";
      button.disabled=Boolean(meal.reason);
      button.addEventListener("click",()=>{
        if(window.confirm("確定支付 "+money(meal.price)+" 食用「"+meal.name+"」嗎？"))
          action("meal/eat",{key:meal.key});
      });
      tile.append(title,desc,gains);
      if(meal.reason){
        const reason=document.createElement("p");
        reason.className="training-blocked";
        reason.textContent=meal.reason;
        tile.append(reason);
      }
      tile.append(button);
      list.append(tile);
    }
  }
  return {renderDiningMenu};
}
