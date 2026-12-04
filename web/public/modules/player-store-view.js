import { displayRetailItemName,displayRetailItemCategory } from "../retail-item-translations.js";

// 住宅商店顯示；即時報價仍從 app 唯一 state 讀取，交易與權限由原 action/server 持有。
export function renderPlayerStoreView({body,view,getState,money,openWholesale,buyFromPlayerRoom,setPlayerRoomPrice}){
  const note=document.createElement("p");
  note.className="small";
  const shop=view.shop;
  note.textContent=shop?
    "住宅商店「"+shop.title+"」｜"+displayRetailItemCategory(shop.category)+
    "｜目前 "+shop.items.length+" 種上架商品；普通存款／現金結帳。":
    "屋主尚未完成這間玩家商店的分類與店名設定。";
  body.append(note);
  if(view.owner||view.spouse){
    const go=document.createElement("button");
    go.type="button";go.textContent="前往問屋／管理商店庫存";
    go.addEventListener("click",()=>openWholesale(view.houseId));
    body.append(go);
  }
  for(const item of shop?.items??[]){
    const tile=document.createElement("div");
    tile.className="training-tile";
    const title=document.createElement("strong");
    title.textContent=displayRetailItemName(item.name)+"｜"+displayRetailItemCategory(item.category);
    const hint=document.createElement("p");hint.className="small";
    hint.textContent="單價 "+money(item.price)+"｜剩餘 "+item.stock+
      " 件｜進貨原價 "+money(item.basePrice);
    const qtyLabel=document.createElement("label");
    qtyLabel.textContent="購買數量";
    const qty=document.createElement("select");
    qty.setAttribute("aria-label",displayRetailItemName(item.name)+"玩家商店購買數量");
    for(let n=1;n<=5;n++){
      const opt=document.createElement("option");
      opt.value=String(n);
      opt.textContent=n+" 件";
      opt.disabled=n>item.stock;
      qty.append(opt);
    }
    qtyLabel.append(qty);
    const payLabel=document.createElement("label");
    payLabel.textContent="付款方式";
    const pay=document.createElement("select");
    const cash=document.createElement("option");
    cash.value="cash";cash.textContent="現金";
    pay.append(cash);
    for(const card of getState().classroomCreditCards??[]){
      const opt=document.createElement("option");
      opt.value="card:"+card.sourceLine;
      opt.textContent="有效信用卡："+displayRetailItemName(card.name);
      pay.append(opt);
    }
    payLabel.append(pay);
    const quote=document.createElement("p");quote.className="small";
    const button=document.createElement("button");
    button.type="button";
    const update=()=>{
      const n=Number(qty.value),cost=n*item.price;
      const bank=pay.value.startsWith("card:");
      const enough=Number.isSafeInteger(cost)&&
        cost<=(bank?getState().character.bank:getState().character.money);
      quote.textContent="合計 "+money(cost)+(bank?"（普通存款）":"（現金）")+
        (!enough?"｜餘額不足":n>item.stock?"｜庫存不足":"");
      button.disabled=!enough||n>item.stock;
      button.textContent=button.disabled?"無法購買":"購買商品";
    };
    qty.addEventListener("change",update);
    pay.addEventListener("change",update);
    button.addEventListener("click",()=>{
      const bank=pay.value.startsWith("card:");
      buyFromPlayerRoom(item,Number(qty.value),bank?"bank":"cash",
        bank?Number(pay.value.slice(5)):undefined);
    });
    update();
    tile.append(title,hint,qtyLabel,payLabel,quote,button);
    if(view.owner||view.spouse){
      const priceLabel=document.createElement("label");
      priceLabel.textContent="店主／配偶調整單價（"+money(item.min)+"～"+money(item.max)+"）";
      const price=document.createElement("input");
      price.type="number";price.min=String(item.min);price.max=String(item.max);
      price.step="1";price.value=String(item.price);
      priceLabel.append(price);
      const set=document.createElement("button");
      set.type="button";set.className="secondary";set.textContent="變更售價";
      set.addEventListener("click",()=>setPlayerRoomPrice(item,Number(price.value)));
      tile.append(priceLabel,set);
    }
    body.append(tile);
  }
  if(shop&&!shop.items.length){
    const empty=document.createElement("p");empty.className="small";
    empty.textContent="目前沒有貨物；屋主可先在問屋進貨後再對外販售。";
    body.append(empty);
  }
  const recent=(getState().playerShopSales??[]).filter(x=>x.houseId===view.houseId).slice(0,12);
  if(recent.length){
    const h=document.createElement("h3");
    h.textContent="近期本人在這間店的交易";
    const list=document.createElement("ol");
    list.className="bank-ledger-list";
    for(const entry of recent){
      const li=document.createElement("li");
      li.textContent=new Date(entry.createdAt).toLocaleString("zh-TW")+"｜"+
        (entry.role==="seller"?"出售":"購入")+"｜"+displayRetailItemName(entry.name)+
        " ×"+entry.quantity+"｜"+money(entry.paid)+
        (entry.cashback?"｜同城回饋 "+money(entry.cashback):"");
      list.append(li);
    }
    body.append(h,list);
  }
}
