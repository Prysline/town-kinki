import { displayRetailItemName } from "../retail-item-translations.js";

// Mailbox presentation only; ownership, send/delete, and API remain in app/server.
export function createMailboxView({getState,el,text,deleteMailboxMessage,mailActions=()=>{}}){
  function renderMailbox(){
    const state=getState();
    if(!state?.character)return;
    const mails=state.mailbox??[];
    text("mail-status","目前保留 "+mails.length+"／50 封郵件，收／寄、純文字與寄禮信共用上限。");
    const mailbox=el("mail-messages");
    mailbox.replaceChildren();
    if(mails.length){
      const entries=document.createElement("ol");entries.className="health-event-list";
      for(const mail of mails){
        const item=document.createElement("li");
        const heading=document.createElement("strong");
        heading.textContent=(mail.direction==="inbox"?"收件｜來自 ":"寄件｜寄給 ")+
          mail.otherName+"｜"+new Date(mail.createdAt).toLocaleString("zh-TW");
        const body=document.createElement("p");body.className="small";
        body.textContent=mail.message;
        item.append(heading,body);
        if(mail.giftName){
          const gift=document.createElement("p");gift.className="small";
          gift.textContent="禮品：「"+displayRetailItemName(mail.giftName)+"」×"+mail.quantity+" 回（日）";
          item.append(gift);
        }
        if(mail.kpointAmount>0){
          const points=document.createElement("p");points.className="small";
          points.textContent="K 點附件："+mail.kpointAmount+" 點";item.append(points);
        }
        const remove=document.createElement("button");
        mailActions(item,mail);
        remove.type="button";remove.textContent="刪除這封信";
        remove.addEventListener("click",()=>deleteMailboxMessage(mail.id));
        item.append(remove);
        entries.append(item);
      }
      mailbox.append(entries);
    }else{
      const note=document.createElement("p");note.className="small";
      note.textContent="信箱目前沒有收件或寄件紀錄。";
      mailbox.append(note);
    }

  }
  return {renderMailbox};
}
