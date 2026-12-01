// Ordinary mail coupon selection. The active ledger remains server-authoritative.
// The M1 gift-view renderer is intentionally unchanged; this adapter is additive.
export function createCouponMailUI({getState,setState,api,render,notify}){
 const form=document.getElementById("gift-coupon-send"),button=document.getElementById("gift-coupon-submit"),status=document.getElementById("gift-coupon-status");
 const recipient=form.elements.namedItem("recipientName"),quantity=form.elements.namedItem("quantity"),message=form.elements.namedItem("message");
 let scope=null,version=0,suspended=false,pending=null,busy=false;
 const key=()=> "town-coupon-mail-pending:"+scope;
 function valid(p){return p?.giftCoupon===true&&Number.isSafeInteger(p.quantity)&&p.quantity>0&&p.quantity<=1000000&&typeof p.recipientName==="string"&&p.recipientName.trim()&&p.recipientName.length<=40&&typeof p.message==="string"&&p.message.trim()&&p.message.length<=1000&&typeof p.requestId==="string"&&/^[A-Za-z0-9_-]{8,80}$/.test(p.requestId);}
 function remember(p){pending=p;try{if(p)sessionStorage.setItem(key(),JSON.stringify(p));else sessionStorage.removeItem(key());}catch{}}
 function sync(){
  const s=getState(),next=!suspended&&s?.mode==="multi"&&s.character&&!s.onsen?.active?s.enterpriseReceiptScope:null;
  if(next!==scope){
   scope=next;version++;pending=null;busy=false;form.reset();
   if(scope)try{const p=JSON.parse(sessionStorage.getItem(key())||"null");if(valid(p))pending=p;}catch{}
  }
  const balance=s?.couponBalance??0;
  form.hidden=!scope||(!pending&&balance<=0);
  if(form.hidden){status.textContent="";return;}
  quantity.max=String(Math.min(1000000,Math.max(balance,pending?.quantity??0)));
  if(pending){recipient.value=pending.recipientName;quantity.value=String(pending.quantity);message.value=pending.message;}
  for(const field of [recipient,quantity,message])field.disabled=busy||Boolean(pending);
  button.disabled=busy;
  button.textContent=busy?"寄券處理中":pending?"重送未確認寄券":"寄送優惠券";
  status.textContent=pending?"上次寄券尚未確認；重送沿用原編號、份數及收件人。":"本人可寄送優惠券："+balance+" 張。";
 }
 function suspend(){suspended=true;sync();}
 function resume(){suspended=false;sync();}
 form.addEventListener("submit",async event=>{
  event.preventDefault();sync();if(!scope||busy)return;
  const v=version;
  if(!pending){
   const p={giftCoupon:true,quantity:Number(quantity.value),recipientName:recipient.value.trim(),message:message.value.trim(),requestId:crypto.randomUUID()};
   if(!valid(p)||p.quantity>(getState().couponBalance??0)){notify("請填寫收件人、有效寄送份數及非空訊息。",true,{source:button});return;}
   if(!window.confirm("確定寄送 "+p.quantity+" 張優惠券給「"+p.recipientName+"」？"))return;
   remember(p);
  }
  const body=pending;
  busy=true;sync();
  try{
   const result=await api("gift/send",body);
   if(v!==version)return;
   if(result.giftResult?.name!=="クーポン"||result.giftResult.sourceLine!==0||result.giftResult.quantity!==body.quantity)throw Error("寄券結果尚未確認，請重送原請求。");
   remember(null);form.reset();setState(result);render();
   notify(result.giftResult.replayed?"寄券已完成，未重複扣券或寄信。":"已寄送 "+body.quantity+" 張優惠券。");
  }catch(e){
   if(v!==version)return;
   if(e.status===400)remember(null);
   notify(e.message,true,{source:button});
  }finally{if(v===version){busy=false;sync();}}
 });
 return {sync,suspend,resume};
}
