// basic.cgi::item_do direct sale of received physical coupons only.
export function createPhysicalCouponSaleUI({getState,setState,api,render,notify,gameNow}){
 const panel=document.getElementById("physical-coupon-sale"),list=document.getElementById("physical-coupon-sale-list");
 let scope=null,version=0,suspended=false,pending=null,busy=false;
 const key=()=>"town-physical-coupon-sale:"+scope;
 const valid=p=>Number.isSafeInteger(p?.itemId)&&p.itemId>0&&Number.isSafeInteger(p.sourceLine)&&p.sourceLine>0&&typeof p.requestId==="string"&&/^[A-Za-z0-9_-]{8,80}$/.test(p.requestId);
 function remember(p){pending=p;try{if(p)sessionStorage.setItem(key(),JSON.stringify(p));else sessionStorage.removeItem(key());}catch{}}
 function tick(){
  for(const button of list.querySelectorAll("button[data-ready-at]")){
   const wait=Math.max(0,Math.ceil((Number(button.dataset.readyAt)-gameNow())/1000));
   button.disabled=busy||Boolean(pending)||wait>0;
   button.textContent=wait>0?"尚需 "+wait+" 秒可出售":"出售剩餘實體優惠券（0 元）";
  }
 }
 function sync(){
  const s=getState(),next=!suspended&&s?.character&&!s.onsen?.active?s.enterpriseReceiptScope:null;
  if(next!==scope){
   scope=next;version++;pending=null;busy=false;
   if(scope)try{const p=JSON.parse(sessionStorage.getItem(key())||"null");if(valid(p))pending=p;}catch{}
  }
  const quotes=scope?(s.physicalCouponSaleOptions??[]):[];
  panel.hidden=!scope||(!pending&&!quotes.length);list.replaceChildren();
  if(panel.hidden)return;
  if(pending){
   const button=document.createElement("button");button.type="button";button.id="physical-coupon-sale-retry";button.disabled=busy;
   button.textContent=busy?"出售處理中":"重送未確認出售";
   button.addEventListener("click",()=>submit());list.append(button);
  }
  for(const quote of quotes){
   const row=document.createElement("div"),label=document.createElement("p"),button=document.createElement("button");
   row.className="inventory-secondary";label.className="small";
   label.textContent="收到的實體優惠券｜剩餘 "+quote.quantity+" 份｜出售價 0 元";
   button.type="button";button.dataset.readyAt=String(quote.readyAt);button.dataset.itemId=String(quote.itemId);
   button.addEventListener("click",()=>submit(quote));row.append(label,button);list.append(row);
  }
  tick();
 }
 async function submit(quote){
  if(!scope||busy)return;
  const v=version,actor=scope;
  if(!pending){
   const current=getState().physicalCouponSaleOptions?.find(x=>x.itemId===quote?.itemId&&x.sourceLine===quote.sourceLine);
   if(!current||gameNow()<current.readyAt)return;
   if(!window.confirm("確定出售此列全部剩餘的實體優惠券？原版出售價為 0 元，不會轉成有效券帳。"))return;
   const p={itemId:current.itemId,sourceLine:current.sourceLine,requestId:crypto.randomUUID()};
   if(!valid(p))return;remember(p);
  }
  const body=pending;busy=true;sync();
  try{
   const result=await api("inventory/coupon/sell",body);
   if(v!==version||actor!==getState()?.enterpriseReceiptScope)return;
   const receipt=result.physicalCouponSaleResult;
   if(result.enterpriseReceiptScope!==actor||receipt?.itemId!==body.itemId||receipt.sourceLine!==body.sourceLine||receipt.price!==0||!Number.isSafeInteger(receipt.quantity)||receipt.quantity<=0)
    throw Error("出售結果尚未確認，請重送原請求。");
   remember(null);setState(result);render();
   notify(receipt.replayed?"出售已完成，未重複扣除物品。":"已出售剩餘 "+receipt.quantity+" 份實體優惠券，收入 0 元。");
  }catch(error){
   if(v!==version||actor!==getState()?.enterpriseReceiptScope)return;
   if(error.status===400)remember(null);
   notify(error.message,true);
  }finally{if(v===version){busy=false;sync();}}
 }
 return {sync,tick,suspend(){suspended=true;sync();},resume(){suspended=false;sync();}};
}
