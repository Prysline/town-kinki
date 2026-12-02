import { displayRetailItemName,displayRetailItemCategory } from "../retail-item-translations.js";

// 回收貨架、本人可售物及收據顯示；原交易及資產權威由 app/server 持有。
export function createRecycleView({getState,el,text,money,submitRecycleAction}){
  function renderRecycle(){
    const state=getState();
    if(!state?.character)return;
    const available=state.recycleAvailable===true;
    text("recycle-status",available?
      "目前城鎮設有回收商店｜貨架最多 50 筆、上架 7 天；所有玩家共用。":
      "目前城鎮沒有回收商店，只能查看本人已持有物品，不可買賣回收品。");
    const market=el("recycle-market");
    market.replaceChildren();
    for(const item of state.recycleListings??[]){
      const tile=document.createElement("div");tile.className="training-tile";
      const title=document.createElement("strong");
      title.textContent=displayRetailItemName(item.name)+"｜"+displayRetailItemCategory(item.category);
      const note=document.createElement("p");note.className="small";
      note.textContent="耐久 "+item.quantity+item.unit+"｜二手售價 "+money(item.price);
      const button=document.createElement("button");button.type="button";
      button.disabled=state.character.money<item.price;
      button.textContent=button.disabled?"現金不足":"購買二手品";
      button.addEventListener("click",()=>submitRecycleAction("buy",{
        listingId:item.id,name:item.name,price:item.price
      }));
      tile.append(title,note,button);
      market.append(tile);
    }
    if(!market.childElementCount){
      const empty=document.createElement("p");empty.className="small";
      empty.textContent=available?"目前無人上架未過期的二手物品。":"所在城鎮沒有回收商店。";
      market.append(empty);
    }
    const sellable=el("recycle-sellable");
    sellable.replaceChildren();
    for(const item of state.recycleSellable??[]){
      const tile=document.createElement("div");tile.className="training-tile";
      const title=document.createElement("strong");
      title.textContent=displayRetailItemName(item.name)+"｜"+displayRetailItemCategory(item.category);
      const note=document.createElement("p");note.className="small";
      note.textContent="剩餘 "+item.quantity+item.unit+"｜預估回收款 "+money(item.payout);
      const button=document.createElement("button");button.type="button";
      const wait=Math.max(0,item.readyAt-(state.gameTimeMs??0));
      button.disabled=!available||!item.canSell;
      button.textContent=!available?"本城無回收商店":
        wait>0?"等待 "+Math.ceil(wait/60000)+" 分鐘":"出售整件";
      button.addEventListener("click",()=>submitRecycleAction("sell",{
        sourceLine:item.sourceLine,name:item.name,price:item.payout
      }));
      tile.append(title,note,button);
      sellable.append(tile);
    }
    if(!sellable.childElementCount){
      const note=document.createElement("p");note.className="small";
      note.textContent="目前沒有可安全出售的本人 Web 物品，原版匯入檔保持唯讀。";
      sellable.append(note);
    }
    const history=el("recycle-history");
    history.replaceChildren();
    const list=document.createElement("ol");list.className="health-event-list";
    for(const entry of state.recycleHistory??[]){
      const line=document.createElement("li");
      line.textContent=new Date(entry.createdAt).toLocaleString("zh-TW")+"｜"+
        (entry.action==="sell"?"出售":"購買")+"｜"+displayRetailItemName(entry.name)+"｜"+
        (entry.amount>=0?"現金收入 ":"現金支出 ")+money(Math.abs(entry.amount));
      list.append(line);
    }
    if(list.childElementCount)history.append(list);
    else{
      const note=document.createElement("p");note.className="small";
      note.textContent="尚無回收交易紀錄。";
      history.append(note);
    }
  }
  return {renderRecycle};
}
