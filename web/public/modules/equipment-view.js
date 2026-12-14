import { displayEquipmentName,displayEquipmentCategory } from "../item-translations.js";

// 裝備屋顯示；鍛造報價事件仍讀取 app 最新 state，交易維持原權威。
export function createEquipmentView({getState,el,text,money,submitEquipmentAction}){
  function renderEquipment(){
    if(!getState()?.character)return;
    const available=getState().equipmentAvailable===true;
    text("equipment-status",available?
      "目前城鎮裝備屋營業中｜獨立原價商品 "+(getState().equipmentGoods??[]).length+
      " 種；可購買、換裝、出售及按原版費用鍛造，B 聯賽中可實際參戰。" :
      "目前城鎮沒有裝備商店。請在地圖中找到該建築，單機模式可先配置。");
    const goodsTarget=el("equipment-goods");
    goodsTarget.replaceChildren();
    const owned=getState().equipmentItems??[];
    for(const item of getState().equipmentGoods??[]){
      const tile=document.createElement("div");tile.className="training-tile";
      const heading=document.createElement("strong");
      heading.textContent=displayEquipmentName(item.name)+"｜"+displayEquipmentCategory(item.category);
      const note=document.createElement("p");note.className="small";
      note.textContent="威力 "+item.power+"｜命中 "+item.accuracy+"%｜可使用 "+item.uses+
        " 次｜售價 "+money(item.price);
      const button=document.createElement("button");button.type="button";
      const duplicate=owned.some(x=>x.name===item.name);
      const affordable=getState().character.money>item.price;
      button.disabled=!available||duplicate||!affordable;
      button.textContent=duplicate?"已持有／已裝備":!affordable?"現金不足":"購買並存入倉庫";
      button.addEventListener("click",()=>submitEquipmentAction("buy",{
        sku:item.sku,itemId:null,name:item.name,amount:-item.price
      }));
      tile.append(heading,note,button);
      goodsTarget.append(tile);
    }
    if(!available){
      const note=document.createElement("p");note.className="small";
      note.textContent="此地沒有裝備屋，無法購買；已有的本人裝備清單仍可查看。";
      goodsTarget.append(note);
    }
    const warehouse=el("equipment-inventory");
    warehouse.replaceChildren();
    for(const item of owned){
      const tile=document.createElement("div");tile.className="training-tile";
      const title=document.createElement("strong");
      title.textContent=displayEquipmentName(item.name)+"｜"+displayEquipmentCategory(item.category)+"｜"+
        (item.status==="equipped"?"已裝備":"倉庫");
      const note=document.createElement("p");note.className="small";
      note.textContent="威力 "+item.power+"｜命中 "+item.accuracy+"%｜剩餘使用 "+item.uses+
        " 次｜等級 "+item.level+"｜經驗 "+item.experience;
      tile.append(title,note);
      if(item.status==="stored"&&available){
        const buttons=document.createElement("div");buttons.className="filters";
        const wear=document.createElement("button");
        wear.type="button";wear.textContent="裝備";
        wear.addEventListener("click",()=>submitEquipmentAction("equip",{
          sku:"item-"+item.id,itemId:item.id,name:item.name,amount:0
        }));
        const sell=document.createElement("button");
        sell.type="button";sell.className="secondary";sell.textContent="出售";
        const price=(getState().equipmentGoods??[]).find(x=>x.sku===item.sku)?.price;
        const credit=Number.isSafeInteger(price)?Math.floor(price*item.level/10):null;
        sell.disabled=credit===null;
        sell.addEventListener("click",()=>submitEquipmentAction("sell",{
          sku:"item-"+item.id,itemId:item.id,name:item.name,amount:credit
        }));
        buttons.append(wear,sell);tile.append(buttons);
      }
      if(available){
        const forge=document.createElement("div");
        forge.className="filters";
        const choices=[0,1,3,5,10,15,25,50];
        function selector(label){
          const wrapper=document.createElement("label");
          wrapper.textContent=label;
          const input=document.createElement("select");
          input.setAttribute("aria-label",displayEquipmentName(item.name)+"鍛造"+label);
          for(const count of choices){
            const option=document.createElement("option");
            option.value=String(count);
            option.textContent=count?"＋"+count:"不增加";
            input.append(option);
          }
          wrapper.append(input);
          forge.append(wrapper);
          return input;
        }
        const power=selector("威力");
        const uses=selector("使用次數");
        const quote=document.createElement("p");
        quote.className="small";
        const button=document.createElement("button");
        button.type="button";
        const update=()=>{
          const p=Number(power.value),u=Number(uses.value);
          const cost=p*10000+u*1000;
          const tooHigh=item.power+p>1000000||item.uses+u>1000000;
          quote.textContent="鍛造費 "+money(cost)+
            (cost>getState().character.money?"｜現金不足":tooHigh?"｜超過安全屬性上限":"");
          button.disabled=(!p&&!u)||cost>getState().character.money||tooHigh;
          button.textContent="鍛造";
        };
        power.addEventListener("change",update);
        uses.addEventListener("change",update);
        button.addEventListener("click",()=>{
          const powerUp=Number(power.value),usesUp=Number(uses.value);
          submitEquipmentAction("forge",{
            sku:"item-"+item.id+"-power-"+powerUp+"-uses-"+usesUp,
            itemId:item.id,name:item.name,powerUp,usesUp,
            amount:-(powerUp*10000+usesUp*1000)
          });
        });
        update();
        forge.append(quote,button);
        tile.append(forge);
      }
      warehouse.append(tile);
    }
    if(!owned.length){
      const note=document.createElement("p");note.className="small";
      note.textContent="本人尚無從 Web 裝備屋購入的裝備；原版 7 欄倉庫舊檔尚未匯入此處。";
      warehouse.append(note);
    }
    const history=el("equipment-history");
    history.replaceChildren();
    const list=document.createElement("ol");list.className="health-event-list";
    for(const tx of getState().equipmentTransactions??[]){
      const row=document.createElement("li");
      const label={buy:"購買",equip:"換裝",sell:"出售",forge:"鍛造"}[tx.action]??tx.action;
      row.textContent=new Date(tx.createdAt).toLocaleString("zh-TW")+"｜"+
        label+"｜"+displayEquipmentName(tx.name)+"｜"+
        (tx.amount<0?"現金支出 "+money(-tx.amount):
         tx.amount>0?"現金收入 "+money(tx.amount):"無金額變動");
      list.append(row);
    }
    if(list.childElementCount)history.append(list);
    else{
      const note=document.createElement("p");note.className="small";
      note.textContent="尚無裝備交易紀錄。";
      history.append(note);
    }
  }
  return {renderEquipment};
}
