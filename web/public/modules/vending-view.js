import { displayVendingName } from "../item-translations.js";

// 自販機顯示與原共享購物車、付款及交易接線分離；state 權威仍由 app 持有。
export function createVendingView({getState,el,text,money,renderShopTable,submitVendingPurchase}){
  function renderVending(){
    const state=getState();
    if(!state?.character)return;
    const available=state.vendingAvailable===true;
    const goods=available?(state.vendingGoods??[]):[];
    text("vending-status",!available?
      "所在城鎮沒有原版自動販賣機。請在地圖中找到「自販機」，單機模式可先配置該建築。" :
      "本期貨架："+(state.vendingPeriod??"尚未初始化")+
      "（當地中午 12 點刷新）｜"+goods.length+
      " 種飲料，均為自販機原始標價，不乘三。所有玩家共用庫存。");
    renderShopTable(el("vending-items"),goods,{
      shopName:"自動販賣機",
      onPurchase:submitVendingPurchase,
      emptyText:available?"本期沒有可售飲料。":"請先進入城鎮中的自動販賣機。"
    });
    const history=el("vending-purchases");
    history.replaceChildren();
    const list=document.createElement("ol");
    list.className="health-event-list";
    for(const entry of (state.retailPurchases??[]).filter(x=>x.shop==="vending")){
      const line=document.createElement("li");
      line.textContent=new Date(entry.createdAt).toLocaleString("zh-TW")+
        "｜"+displayVendingName(entry.name)+" ×"+entry.quantity+"｜"+
        (entry.payment==="bank"?"信用卡／普通存款":"現金")+"支付 "+money(entry.paid)+
        (entry.merged?"｜已合併耐久":"")+
        "｜目前對應持有物耐久 "+(entry.remaining??"?")+(entry.unit??"");
      list.append(line);
    }
    if(list.childElementCount)history.append(list);
    else{
      const note=document.createElement("p");
      note.className="small";
      note.textContent="尚無自動販賣機購物紀錄。";
      history.append(note);
    }
  }
  return {renderVending};
}
