// Display only: the original pending requests, owner, API and game state remain in app.js.
export function renderCouponShopView({state,el,text,displayRetailItemName,getPendingCoupon,couponOwner,couponRedemptionBusy,submitCouponRedemption}){
  const available=state.couponShopAvailable===true;
  text("coupon-shop-status",available?
    "目前城鎮有原版優惠券兌換所；使用 Web 事件取得的點數兌換獎品。":
    "目前城鎮沒有「優惠券兌換所」。可在單機地圖編輯器放置該原版建築，或前往已有兌換所的城鎮。");
  const target=el("coupon-rewards");
  target.replaceChildren();
  for(const reward of state.couponRewards??[]){
    const tile=document.createElement("div");
    tile.className="training-tile";
    const heading=document.createElement("strong");
    heading.textContent=displayRetailItemName(reward.originalName);
    const info=document.createElement("p");info.className="small";
    info.textContent="需要 "+reward.requiredCoupons+" 點｜獎品耐久 "+
      reward.rewardDurability+" "+reward.rewardDurabilityUnit+
      "（是獎品本身的耐久，並非優惠券到期時間）";
    const button=document.createElement("button");
    button.type="button";
    const pending=getPendingCoupon(couponOwner(),reward);
    button.textContent=couponRedemptionBusy?"兌換處理中":pending?"重試上次兌換":
      reward.canRedeem?"兌換這件獎品":"目前不可兌換";
    button.disabled=couponRedemptionBusy||(!pending&&!reward.canRedeem);
    const reason=document.createElement("p");reason.className="small";
    reason.textContent=pending?"上次請求尚未確認；重試會使用同一編號。":reward.reason??"";
    reason.hidden=!reason.textContent;
    button.addEventListener("click",()=>submitCouponRedemption(reward));
    tile.append(heading,info,button,reason);
    target.append(tile);
  }
  const history=el("coupon-redemptions");
  history.replaceChildren();
  const entries=state.couponRedemptions??[];
  if(!entries.length){
    const empty=document.createElement("p");empty.className="small";
    empty.textContent="尚無兌換紀錄。";
    history.append(empty);
    return;
  }
  const list=document.createElement("ol");list.className="health-event-list";
  for(const entry of entries){
    const li=document.createElement("li");
    li.textContent=new Date(entry.createdAt).toLocaleString("zh-TW")+"｜"+
      displayRetailItemName(entry.originalName)+"（扣 "+entry.couponCost+" 點；持有物行號 "+
      entry.sourceLine+"）";
    list.append(li);
  }
  history.append(list);
}
