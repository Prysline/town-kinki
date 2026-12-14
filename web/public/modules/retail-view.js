import { displayRetailItemName,displayRetailItemCategory } from "../retail-item-translations.js";

// 百貨顯示：只讀 app 目前狀態，購物車、結帳與交易權威仍由原接線持有。
export function createRetailView({getState,el,text,money,renderShopTable,submitRetailPurchase}){
  function renderRetail(){
    const state=getState();
    if(!state?.character)return;
    const choices=state.retailAvailable??[];
    const select=el("retail-shop-select");
    for(const option of select.options)option.disabled=!choices.includes(option.value);
    if(!choices.includes(select.value))select.value=choices[0]??"depart1";
    const shop=select.value;
    const search=el("retail-search").value.trim().toLocaleLowerCase("zh-TW");
    const goods=(state.retailGoods??[]).filter(item=>item.shop===shop&&
      (item.name.toLocaleLowerCase("zh-TW").includes(search)||
       displayRetailItemName(item.name).toLocaleLowerCase("zh-TW").includes(search)||
       item.category.toLocaleLowerCase("zh-TW").includes(search)||
       displayRetailItemCategory(item.category).toLocaleLowerCase("zh-TW").includes(search)));
    text("retail-status",!choices.length?
      "目前城鎮沒有已配置的百貨店。請先在地圖中找到百貨店，單機模式可配置原版建築代碼。" :
      !choices.includes(shop)?"這間百貨店不在目前城鎮。" :
      (state.retailDay??"今日")+"｜符合搜尋的商品 "+goods.length+
      " 種。請先選擇商品再統一結帳；每筆可買 1～5 件，一般持有上限 25 格、購入禮品 10 格。");
    renderShopTable(el("retail-items"),goods,{
      shopName:shop,
      onPurchase:submitRetailPurchase,
      emptyText:choices.length?"目前沒有符合條件的上架商品。":"尚無可進入的百貨店。"
    });
    const receipts=el("retail-purchases");
    receipts.replaceChildren();
    const list=document.createElement("ol");list.className="health-event-list";
    for(const purchase of (state.retailPurchases??[]).filter(x=>x.shop!=="vending")){
      const line=document.createElement("li");
      line.textContent=new Date(purchase.createdAt).toLocaleString("zh-TW")+
        "｜"+(purchase.shop==="depart2"?"百貨二":"百貨一")+"｜"+displayRetailItemName(purchase.name)+
        " ×"+purchase.quantity+"｜"+(purchase.payment==="bank"?"信用卡／普通存款":"現金")+
        "支付 "+money(purchase.paid)+
        (purchase.merged?"｜已合併耐久":"")+
        "｜目前對應持有物耐久 "+(purchase.remaining??"?")+(purchase.unit??"");
      list.append(line);
    }
    if(!list.childElementCount){
      const empty=document.createElement("p");empty.className="small";
      empty.textContent="尚無百貨店購物紀錄。";
      receipts.append(empty);
    }else receipts.append(list);
  }
  return {renderRetail};
}
