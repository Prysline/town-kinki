import { displayRetailItemName,displayRetailItemCategory } from "../retail-item-translations.js";

// 禮品轉換與寄送畫面；原 API、信件及資產交易保持在 app/server。
export function createGiftView({getState,el,text,money,notify,submitGiftAction}){
  function renderGiftShop(){
    const state=getState();
    if(!state?.character)return;
    const available=state.giftShopAvailable===true;
    text("gift-status",available?
      "目前城鎮設有禮品店，轉換每次現金 50,000 元；本人未寄送禮品及收件方收到的禮品各有 10 格限制。":
      "所在城鎮沒有禮品店；不能在此轉換物品，但已持有的禮品仍可寄送給其他角色。");
    const target=el("gift-sources");
    target.replaceChildren();
    for(const item of state.giftSources??[]){
      const tile=document.createElement("div");
      tile.className="training-tile";
      const heading=document.createElement("strong");
      heading.textContent=displayRetailItemName(item.name)+"｜"+displayRetailItemCategory(item.category);
      const detail=document.createElement("p");
      detail.className="small";
      detail.textContent="剩餘 "+item.quantity+item.unit+"｜物品來源 #"+item.sourceLine;
      tile.append(heading,detail);
      if(item.canConvert&&available){
        const label=document.createElement("label");
        label.textContent="轉換耐久（輸入 0 表示全部）";
        const qty=document.createElement("input");
        qty.type="number";qty.min="0";qty.max=String(item.quantity);
        qty.step="1";qty.value="0";
        label.append(qty);
        const button=document.createElement("button");
        button.type="button";
        button.textContent="支付 50,000 元轉換為禮品";
        button.disabled=state.character.money<50000;
        button.addEventListener("click",()=>{
          const count=Number(qty.value);
          if(!Number.isSafeInteger(count)||count<0||count>item.quantity){
            notify("轉換數量需為 0 或不超過剩餘耐久的正整數",true);return;
          }
          submitGiftAction("convert",{
            sourceLine:item.sourceLine,quantity:count,name:item.name
          });
        });
        tile.append(label,button);
      }
      if(item.canSend){
        const label=document.createElement("label");
        label.textContent="收件人角色名稱";
        const person=document.createElement("input");
        person.type="text";person.maxLength=40;person.placeholder="輸入對方完整角色名稱";
        label.append(person);
        const quantityLabel=document.createElement("label");
        quantityLabel.textContent="寄送份數";
        const qty=document.createElement("input");
        qty.type="number";qty.min="1";qty.max=String(item.quantity);
        qty.step="1";qty.value="1";
        quantityLabel.append(qty);
        const messageLabel=document.createElement("label");
        messageLabel.textContent="隨禮附上的站內信內容（必填）";
        const message=document.createElement("textarea");
        message.rows=2;message.maxLength=1000;
        message.placeholder="寫給收件人的訊息（最多 1,000 字）";
        message.value="送給你的禮物";
        messageLabel.append(message);
        const button=document.createElement("button");
        button.type="button";button.textContent="寄禮並寄送雙方站內信";
        button.addEventListener("click",()=>{
          const count=Number(qty.value);
          const to=person.value.trim();
          if(!to||!Number.isSafeInteger(count)||count<1||count>item.quantity||
             !message.value.trim()||message.value.length>1000){
            notify("請填寫收件人、有效份數及 1～1,000 字的信件內容",true);return;
          }
          submitGiftAction("send",{sourceLine:item.sourceLine,
            quantity:count,recipientName:to,name:item.name,message:message.value.trim()});
        });
        tile.append(label,quantityLabel,messageLabel,button);
      }
      target.append(tile);
    }
    if(!target.childElementCount){
      const note=document.createElement("p");note.className="small";
      note.textContent="尚無可安全轉換或寄送的本人 Web 物品；原版匯入的 33 欄封存不會直接改寫。";
      target.append(note);
    }
    const history=el("gift-events");
    history.replaceChildren();
    const list=document.createElement("ol");list.className="health-event-list";
    for(const event of state.giftEvents??[]){
      const line=document.createElement("li");
      line.textContent=new Date(event.createdAt).toLocaleString("zh-TW")+"｜"+
        (event.action==="convert"?"轉換禮品":"寄送給 "+(event.recipientName??"收件人"))+
        "｜"+displayRetailItemName(event.name)+" ×"+(event.quantity||"全部")+
        (event.fee?"｜手續費 "+money(event.fee):"");
      list.append(line);
    }
    if(list.childElementCount)history.append(list);
    else{
      const note=document.createElement("p");note.className="small";
      note.textContent="尚無禮品轉換與寄送紀錄。";
      history.append(note);
    }
  }
  return {renderGiftShop};
}
