// Candidate original item-page ordinary sale controls. Server projections own
// eligibility, identity, price and ordering. Refresh is an explicit item-page
// gesture; passive render never performs a request.
const ordinary="inventory/direct-sale",confirmed=ordinary+"/confirmed-target";
const positive=n=>Number.isSafeInteger(n)&&n>0;
function payload(offer,dual,requestId){
  if(!offer||!positive(offer.itemId)||!positive(offer.sourceLine)||
     typeof offer.name!=="string"||!offer.name||typeof offer.category!=="string"||!offer.category||
     !Number.isSafeInteger(offer.amount)||offer.amount<0)return null;
  const body={itemId:offer.itemId,sourceLine:offer.sourceLine,name:offer.name,category:offer.category,requestId};
  if(dual){
    if(offer.amount!==0||!positive(offer.targetItemId)||!positive(offer.targetSourceLine)||
       offer.targetItemId===offer.itemId||offer.targetSourceLine===offer.sourceLine)return null;
    Object.assign(body,{targetItemId:offer.targetItemId,targetSourceLine:offer.targetSourceLine,confirm:true});
  }
  return body;
}
const storageKey=s=>"town-ordinary-sale-pending:"+s;
function validPending(p){
  if(!p||!p.body||![ordinary,confirmed].includes(p.route))return false;
  const b=p.body,dual=p.route===confirmed;
  if(typeof b.requestId!=="string"||!/^[A-Za-z0-9_-]{8,80}$/.test(b.requestId))return false;
  const expected=payload({...b,amount:0},dual,b.requestId);
  return Boolean(expected)&&Object.keys(b).length===Object.keys(expected).length&&
    Object.keys(expected).every(k=>b[k]===expected[k]);
}
export function createOrdinarySaleController({getState,getScope,api,view,confirm,random,accept,notice,storage=null}){
  let scope=null,version=0,snapshot=null,busy=false,suspended=false,offers=[],message="";
  const pending=new Map();
  function remember(s,p){
    if(p)pending.set(s,p);else pending.delete(s);
    try{if(p)storage?.setItem(storageKey(s),JSON.stringify(p));else storage?.removeItem(storageKey(s));}catch{}
  }
  function restore(s){
    if(!s||pending.has(s))return;
    try{
      const p=JSON.parse(storage?.getItem(storageKey(s))??"null");
      if(validPending(p))pending.set(s,p);
      else storage?.removeItem(storageKey(s));
    }catch{}
  }
  const alive=(s,v)=>!suspended&&scope===s&&version===v&&getScope()===s;
  function paint(){
    view({enabled:Boolean(scope),busy,offers:offers.slice(),pending:pending.get(scope)??null,message});
  }
  function sync(){
    const next=suspended?null:getScope();
    const current=getState();
    if(next!==scope){
      scope=next;version++;busy=false;offers=[];message="";restore(scope);
    }else if(current!==snapshot&&!busy){
      offers=[];message="";
    }
    snapshot=current;paint();
  }
  function suspend(){suspended=true;sync();}
  function resume(){suspended=false;sync();}
  async function refresh(){
    sync();if(!scope||busy||pending.has(scope))return;
    const s=scope,v=version,initial=getState();busy=true;offers=[];message="正在核對原版出售選項…";paint();
    try{
      await api("inventory/open",{});
      if(!alive(s,v))return;
      const [a,b]=await Promise.all([api(ordinary),api(confirmed)]);
      if(!alive(s,v))return;
      if(getState()!==initial){message="持有物資料已更新，請重新取得出售選項。";return;}
      if(!Array.isArray(a.items)||!Array.isArray(b.items))throw Error("出售選項格式不正確");
      offers=[...a.items.map(offer=>({offer,dual:false})),...b.items.map(offer=>({offer,dual:true}))].filter(x=>payload(x.offer,x.dual,"preview"));
      message=offers.length?"出售金額與實際目標由伺服器再次確認。":"目前沒有已核證的普通出售選項。";
    }catch(error){if(alive(s,v))message=error.message;}
    finally{if(alive(s,v)){busy=false;paint();}}
  }
  async function submit(entry=null){
    sync();if(!scope||busy)return;
    const s=scope,v=version,initial=getState();let p=pending.get(s);
    if(!p){
      if(!offers.includes(entry))return;
      const body=payload(entry.offer,entry.dual,random());
      if(!body)return;
      const prompt=entry.dual?
        "原版實際出售目標不同：表單記錄 "+body.sourceLine+"，實際移除記錄 "+body.targetSourceLine+"，收入 0 元。確定只移除實際目標？":
        "確定出售「"+entry.offer.name+"」？預估收入 "+entry.offer.amount+" 元。";
      if(!confirm(prompt))return;
      p={route:entry.dual?confirmed:ordinary,body};remember(s,p);
    }else if(!confirm("重新確認上次出售結果？將沿用原身份與請求編號，不會重複出售。"))return;
    busy=true;offers=[];message="出售結果確認中…";paint();
    try{
      const next=await api(p.route,p.body);
      const result=next?.inventoryDirectSaleResult;
      const dual=p.route===confirmed;
      if(next?.enterpriseReceiptScope!==s||!result||
         result.itemId!==(dual?p.body.targetItemId:p.body.itemId)||
         result.sourceLine!==(dual?p.body.targetSourceLine:p.body.sourceLine)||
         result.name!==p.body.name||result.category!==p.body.category||
         !Number.isSafeInteger(result.amount)||result.amount<0||
         (dual&&(result.amount!==0||result.form?.itemId!==p.body.itemId||result.form?.sourceLine!==p.body.sourceLine)))
        throw Error("出售回執身份尚未確認");
      if(pending.get(s)===p)remember(s,null);
      if(!alive(s,v))return;
      message="出售已確認，請重新取得出售選項。";
      if(getState()===initial)accept(next);
      else message="出售已確認，遊戲資料已變更，請更新資料後重新取得選項。";
      notice(result.replayed?"已確認原出售回執，沒有重複入帳。":"已出售，收入 "+result.amount+" 元。");
    }catch(error){
      if(alive(s,v))message=error.message+"；如結果未確認，可沿用原請求重送。";
    }finally{if(alive(s,v)){busy=false;paint();}}
  }
  function abandon(){
    sync();if(!scope||busy||!pending.has(scope))return;
    if(!confirm("放棄本頁未確認請求的重送紀錄？這不會取消已完成的交易。請重新取得本人出售選項核對。"))return;
    remember(scope,null);offers=[];message="已停止重送；請重新取得出售選項確認目前持有物。";paint();
  }
  return {sync,suspend,resume,refresh,submit,abandon};
}
export function createOrdinarySaleUI({document,el,getState,getScope,api,confirm,random,accept,notice,displayName,money}){
  let controller;
  function view({enabled,busy,offers,pending,message}){
    const root=el("ordinary-sale-options"),refresh=el("ordinary-sale-refresh");
    root.replaceChildren();
    refresh.disabled=!enabled||busy||Boolean(pending);
    el("ordinary-sale-status").textContent=enabled?message:"";
    if(!enabled)return;
    if(pending){
      const button=document.createElement("button");button.type="button";button.className="secondary";
      button.textContent="重新確認上次出售";button.disabled=busy;
      button.addEventListener("click",()=>controller.submit());
      const abandon=document.createElement("button");abandon.type="button";abandon.className="secondary";
      abandon.textContent="停止重送並重新核對";abandon.disabled=busy;
      abandon.addEventListener("click",()=>controller.abandon());root.append(button,abandon);return;
    }
    for(const entry of offers){
      const {offer,dual}=entry,row=document.createElement("div"),label=document.createElement("p"),button=document.createElement("button");
      row.className="inventory-gift-row";label.className="small";
      label.textContent=displayName(offer.name)+"｜"+money(offer.amount)+(dual?"｜實際目標 "+offer.targetSourceLine+"（表單 "+offer.sourceLine+"）":"｜記錄 "+offer.sourceLine);
      button.type="button";button.className="secondary";button.disabled=busy;
      button.textContent=dual?"確認不同實際目標（0 元）":"出售";
      button.addEventListener("click",()=>controller.submit(entry));row.append(label,button);root.append(row);
    }
  }
  let storage=null;try{storage=globalThis.sessionStorage;}catch{}
  controller=createOrdinarySaleController({getState,getScope,api,view,confirm,random,accept,notice,storage});
  el("ordinary-sale-refresh").addEventListener("click",()=>controller.refresh());
  return controller;
}
