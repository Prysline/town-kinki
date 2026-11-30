// HS-03/04 UI adapter. All prices/eligibility and mutations are authoritative on server.
export const enterpriseLabels=Object.freeze({branch:"分店",operation:"運營公司",corporation:"股份有限公司",resale:"持有物販賣店"});
export function remodelCost(design,multiplier){
 if(!design?.supported)return null;
 const value=Math.trunc(design.priceWan*multiplier)*10000;
 return Number.isSafeInteger(value)&&value>=0?value:null;
}
export function createEnterpriseUI({getState,setState,getSpot,api,render,notify,money,statLabels,displayJobName,closeRoom,selectFacilityTab}){
 const el=id=>document.getElementById(id);
 const node=(tag,label)=>{const n=document.createElement(tag);if(label!==undefined)n.textContent=label;return n;};
 const option=(value,label)=>{const n=node("option",label);n.value=value;return n;};
 const select=entries=>{const n=node("select");for(const [value,label] of entries)n.append(option(value,label));return n;};
 const field=(label,input)=>{const n=node("label",label);n.append(input);return n;};
 const button=label=>{const n=node("button",label);n.type="button";return n;};
 let busy=false,view=null,scope=null,makeView=null,makePending=null;
 const pending=new Map();
 const routes=new Set(["enterprise/build","enterprise/remodel","enterprise/action","enterprise/resale","enterprise/manufacture"]);
 const storageKey=actor=>"town-enterprise-receipt-v1:"+actor;
 function identity(){return getState()?.enterpriseReceiptScope??null;}
 function checkScope(){
  const next=identity();
  if(scope===next)return;
  pending.clear();view=null;makeView=null;makePending=null;scope=next;
  if(!scope)return;
  try{
   const entry=JSON.parse(sessionStorage.getItem(storageKey(scope))??"null");
   if(entry&&routes.has(entry.path)&&entry.data&&typeof entry.data==="object"&&!Array.isArray(entry.data)&&
      /^[A-Za-z0-9_-]{8,96}$/.test(entry.id)){
    pending.set(JSON.stringify([entry.path,entry.data]),entry.id);
   }
  }catch{}
 }
 function savePending(actor){
  if(!actor)return;
  try{
   const entry=pending.entries().next().value;
   if(!entry){sessionStorage.removeItem(storageKey(actor));return;}
   const [path,data]=JSON.parse(entry[0]);
   sessionStorage.setItem(storageKey(actor),JSON.stringify({path,data,id:entry[1]}));
  }catch{}
 }
 function close(){view=null;makeView=null;el("enterprise-visit-panel").hidden=true;}
 function paymentOptions(){
  return [["cash","現金"],...(getState()?.classroomCreditCards??[]).map(c=>["credit:"+c.sourceLine,c.name+"（本人信用卡）"])];
 }
 function paymentData(value){return value==="cash"?{payment:"cash"}:{payment:"credit",cardSourceLine:Number(value.split(":")[1])};}
 async function mutate(path,data){
  checkScope();
  const actor=scope,key=JSON.stringify([path,data]);
  if(!actor||!routes.has(path))throw Error("企業操作缺少有效角色");
  if(pending.size&&!pending.has(key))throw Error("請先確認上一筆未完成的企業交易");
  let id=pending.get(key);if(!id){id=crypto.randomUUID();pending.set(key,id);savePending(actor);}
  try{
   const next=await api(path,{...data,requestId:id});
   if(identity()!==actor)throw Error("登入狀態已變更，請重新查詢");
   pending.delete(key);savePending(actor);setState(next);render();return next.enterpriseResult;
  }catch(e){
   // 400 comes from enterprise transaction rejection (rollback, or invalid
   // request). Authentication/bathing/transport errors do not resolve a receipt.
   if(identity()===actor&&e.status===400){pending.delete(key);savePending(actor);}
   else notify("尚未確認交易結果；請回住宅頁重送原請求。",true);
   throw e;
  }
 }
 function renderBuild(){
  checkScope();
  const root=el("enterprise-build-panel"),s=getState(),rules=s?.enterpriseCatalog,catalog=s?.houseCatalog;
  const oldKind=root.querySelector("select[name=kind]")?.value,oldImage=root.querySelector("select[name=image]")?.value,oldPayment=root.querySelector("select[name=payment]")?.value;
  root.replaceChildren();root.hidden=!rules||!catalog||(!s.houses?.length&&!pending.size);
  if(root.hidden)return;
  if(pending.size){
   const [key]=pending.keys(),[path,data]=JSON.parse(key);
   const resume=button("重送未確認的企業交易");resume.id="enterprise-retry-pending";resume.disabled=busy;
   const label=path+" / "+(data.action??data.kind??"");
   root.append(node("p","尚有未確認交易："+label+"。重送沿用原識別碼及原參數，不建立另一筆交易。"),resume);
   resume.addEventListener("click",async()=>{
    if(busy)return;
    busy=true;resume.disabled=true;
    try{
     const result=await mutate(path,data);makePending=null;
     notify(result.replayed?"已確認先前交易完成，未重複執行。":"已確認原企業交易完成。");
     if(view)await loadView(view.houseId,view.kind);
    }catch(e){notify(e.message,true);}finally{busy=false;render();renderVisit();}
   });
   return;
  }
  root.append(node("h3","追加建物"),node("p","每種類一棟；外觀價格依原版倍率，股份有限公司及持有物販賣店另需通過基本能力審查。"));
  const available=rules.kinds.filter(k=>!s.houses.some(h=>h.kind===k));
  if(s.houses.length>=rules.maxBuildings||!available.length){root.append(node("p","已達追加建物上限。"));return;}
  const kinds=select(available.map(k=>[k,enterpriseLabels[k]]));kinds.name="kind";
  const designs=select(catalog.designs.filter(d=>remodelCost(d,rules.appearanceMultiplier)!==null).map(d=>[d.id,d.id.split("/").pop()+"（"+money(remodelCost(d,rules.appearanceMultiplier))+"）"]));designs.name="image";
  const pay=select(paymentOptions());pay.name="payment";
  for(const [n,v] of [[kinds,oldKind],[designs,oldImage],[pay,oldPayment]])if([...n.options].some(o=>o.value===v))n.value=v;
  const quote=node("p","選定空地、建物及外觀後，向伺服器確認報價。");
  const submit=button("查詢報價並建造");
  const spot=getSpot(),tile=spot?s.map?.cells[spot.row*16+spot.column]:null;
  submit.disabled=busy||!["空地","空地2","空地3","空地4"].includes(tile?.raw)||!designs.value;
  submit.addEventListener("click",async()=>{
   if(busy)return;
   const args={kind:kinds.value,image:designs.value,row:spot.row,column:spot.column,...paymentData(pay.value)};
   busy=true;submit.disabled=true;
   try{
    const q=await api("enterprise/quote?kind="+encodeURIComponent(args.kind)+"&image="+encodeURIComponent(args.image));
    quote.textContent="地價 "+money(q.landWan*10000)+"；外觀 "+money(q.appearanceWan*10000)+"；追加費 "+money(q.extraWan*10000)+"；合計 "+money(q.total);
    if(!window.confirm("確認建造"+enterpriseLabels[args.kind]+"，支付 "+money(q.total)+"？"))return;
    const r=await mutate("enterprise/build",args);
    notify("追加建物已建造，費用 "+money(r.quote.total)+"。");
   }catch(e){notify(e.message,true);}finally{busy=false;renderBuild();}
  });
  root.append(field("建物種類",kinds),field("外觀",designs),field("付款",pay),quote,submit);
 }
 function makeRemodelForm(house,catalog){
  const form=node("form");form.className="house-remodel-form";
  const rules=getState().enterpriseCatalog;
  const designs=select([["","保持現狀（免費）"],...catalog.designs.filter(d=>remodelCost(d,rules.appearanceMultiplier)!==null).map(d=>[d.id,d.id.split("/").pop()+"（"+money(remodelCost(d,rules.appearanceMultiplier))+"）"])]);
  const desc=node("p","追加建物只改外觀，依原版倍率收取現金，不調整室內等級。");
  const submit=node("button","確認改裝");submit.type="submit";submit.disabled=busy;
  form.append(node("strong","追加建物改裝"),desc,field("外觀",designs),submit);
  form.addEventListener("submit",async e=>{
   e.preventDefault();if(busy)return;
   const image=designs.value,amount=image?remodelCost(catalog.designs.find(d=>d.id===image),rules.appearanceMultiplier):0;
   if(amount===null||!window.confirm("確認改裝「"+house.name+"」，現金支付 "+money(amount)+"？"))return;
   busy=true;submit.disabled=true;
   try{const r=await mutate("enterprise/remodel",{houseId:house.id,image});notify("追加建物改裝完成，費用 "+money(r.quote.total)+"。");}
   catch(e){notify(e.message,true);}finally{busy=false;render();}
  });
  return form;
 }
 async function loadView(houseId,kind){
  const actor=identity(),route=kind==="resale"?"enterprise/resale":"enterprise/overview";
  const next=await api(route+"?houseId="+encodeURIComponent(houseId));
  if(identity()!==actor)throw Error("登入狀態已變更，請重新查詢");
  view=next;renderVisit();
 }
 async function open(houseId,kind){
  checkScope();if(busy)return;closeRoom();
  busy=true;
  try{if(kind!=="resale"&&!pending.size)await mutate("enterprise/action",{houseId,action:"open"});await loadView(houseId,kind);selectFacilityTab("house");el("enterprise-visit-panel").scrollIntoView({behavior:"smooth",block:"start"});}
  catch(e){notify(e.message,true);}finally{busy=false;render();renderVisit();}
 }
 async function operate(data){
  if(busy||!view)return;
  if(pending.size){notify("請先在住宅頁確認未完成交易。",true);return;}
  const {houseId,kind}=view;busy=true;renderVisit();
  try{
   const result=await mutate(kind==="resale"?"enterprise/resale":"enterprise/action",{houseId,...data});await loadView(houseId,kind);
   notify(result.cost===undefined?"企業操作完成。":"教育完成，費用 "+money(result.cost)+"，能力提升 "+result.gain+"。");
  }catch(e){notify(e.message,true);}finally{busy=false;render();renderVisit();}
 }
 function renderVisit(){
  const s=getState(),panel=el("enterprise-visit-panel"),body=el("enterprise-visit-body");
  if(!view||!s?.townHouses?.some(h=>h.id===view.houseId)){close();return;}
  panel.hidden=false;body.replaceChildren();el("enterprise-visit-title").textContent=enterpriseLabels[view.kind];
  if(view.kind==="resale"){renderResale(body);return;}
  body.append(node("p","員工 "+view.employees.length+" / "+view.employeeLimit+"；每日收益投影 "+money(view.income.ownerTotal)));
  const reload=button("重新訪問");reload.disabled=busy;reload.addEventListener("click",()=>open(view.houseId,view.kind));body.append(reload);
  if(view.owner&&view.employees.length<view.employeeLimit){const hire=button("新增員工");hire.disabled=busy;hire.addEventListener("click",()=>operate({action:"hire"}));body.append(hire);}
  for(const [i,e] of view.employees.entries()){
   const p=node("p","員工 "+(i+1)+"｜"+displayJobName(e.job||"浮浪者")+"｜綜合能力 "+e.score+"｜畫面收益 "+money(e.displayIncome??0));
   const stats=node("p",Object.entries(e.stats).map(([k,v])=>(statLabels[k]??k)+" "+v).join("、"));body.append(p,stats);
  }
  if(view.board)renderBoard(body);
  if(view.kind==="corporation"&&view.owner)renderManufacturing(body);
  if(!view.canTrain){body.append(node("p","你沒有企業教育權限。"));return;}
  const indices=select([...view.employees.map((_,i)=>[String(i),"員工 "+(i+1)]),...(view.kind==="corporation"?[["all","全員"]]:[])]);
  const stats=select([...Object.entries(statLabels),...(view.kind==="corporation"?[["food","食材"]]:[])]);
  const amounts=select([1,2,3,5,10,20,30,50,80,100,200,300,500,800,1000].filter(n=>view.kind!=="corporation"||n>=10).map(n=>[String(n),String(n)]));
  const pay=select(paymentOptions()),train=button("確認教育");train.disabled=busy||!view.employees.length;
  train.addEventListener("click",()=>{
   const amount=Number(amounts.value);
   if(!window.confirm("確認教育？實際教育費、能力及冷卻由伺服器檢查。"))return;
   operate({action:indices.value==="all"?"train-all":"train",indices:indices.value==="all"?[]:[Number(indices.value)],stat:stats.value,amount,...paymentData(pay.value)});
  });
  body.append(field("員工",indices),field("教育項目",stats),field("投入量",amounts),field("付款",pay),train);
 }
 async function fetchManufacturing(){
  const actor=identity(),houseId=view?.houseId;
  const result=await api("enterprise/manufacture?houseId="+encodeURIComponent(houseId));
  if(identity()!==actor||view?.houseId!==houseId)throw Error("訪問狀態已變更，請重新查詢");
  makeView=result;
 }
 async function openManufacturing(){
  if(busy||!view)return;
  busy=true;
  try{await fetchManufacturing();}
  catch(e){notify(e.message,true);}finally{busy=false;renderVisit();}
 }
 async function finishManufacturing(data){
  try{
   const result=await mutate("enterprise/manufacture",data);
   makePending=null;
   notify("生產完成："+result.productName+"，庫存 "+result.quote.stock+"，耐久 "+result.quote.durability+"。");
   await fetchManufacturing();
  }catch(e){
   if(e.status===400)makePending=null;
   throw e;
  }
 }
 function renderManufacturing(root){
  const section=node("section"),title=node("h3","原創商品製造");
  section.append(title,node("p","依員工能力、食材及人數決定製造上限；每天一次。產品加入本人一般住宅商店。"));
  const reload=button("查閱製造材料");reload.disabled=busy;reload.addEventListener("click",openManufacturing);section.append(reload);
  if(makePending&&!pending.size&&makePending.houseId===view.houseId){
   const retry=button("重送未確認的生產請求");retry.disabled=busy;
   retry.addEventListener("click",async()=>{
    if(busy)return;busy=true;
    try{await finishManufacturing(makePending);}
    catch(e){notify(e.message,true);}finally{busy=false;render();renderVisit();}
   });section.append(retry);
  }
  if(!makeView||makeView.houseId!==view.houseId){root.append(section);return;}
  const info=makeView;
  section.append(node("p","商店類別："+info.category+"；員工耐久基數："+info.materials.durabilityBase+"；食材 "+info.materials.foodTenths/10+"；可用資產 "+money(info.assets)));
  if(!info.canProduce){section.append(node("p","本日已完成生產。"));root.append(section);return;}
  const name=node("input");name.value=info.defaultName;name.maxLength=100;
  const comment=node("input");comment.value="【備考】";comment.maxLength=100;
  const number=(placeholder,step="1")=>{const n=node("input");n.type="number";n.min="0";n.step=step;n.placeholder=String(placeholder);return n;};
  section.append(field("品名",name),field("備註",comment));
  const statInputs={};
  for(const [key,label] of Object.entries(statLabels)){
   const n=number(Math.min(info.materials.stats[key]??0,500));statInputs[key]=n;section.append(field(label+"（材料 "+(info.materials.stats[key]??0)+"）",n));
  }
  const calories=number(info.materials.foodTenths/10,"0.1");
  const stock=number("預設 1"),durability=number("預設最大耐久"),price=number("預設耐久×1000");
  const interval=number(10),body=number(0),brain=number(0);
  section.append(field("熱量（kcal）",calories),field("庫存",stock),field("耐久",durability),field("原價（問屋價）",price),field("使用間隔（分鐘）",interval),field("身體消耗",body),field("頭腦消耗",brain));
  const submit=button("查詢製造報價並生產");submit.disabled=busy||pending.size>0||Boolean(makePending);
  submit.addEventListener("click",async()=>{
   if(busy)return;
   const nat=n=>{if(n.value==="")return undefined;const value=Number(n.value);if(!Number.isSafeInteger(value)||value<0)throw Error("請輸入非負整數");return value;};
   let input;
   try{
    input={name:name.value,comment:comment.value,stats:Object.fromEntries(Object.entries(statInputs).map(([k,n])=>[k,nat(n)])),stock:nat(stock),durability:nat(durability),price:nat(price),intervalMinutes:nat(interval),bodyCost:nat(body),brainCost:nat(brain)};
    if(calories.value!==""){
     if(!/^\d+(?:\.\d)?$/.test(calories.value))throw Error("熱量最多一位小數");
     const tenths=Math.round(Number(calories.value)*10);if(!Number.isSafeInteger(tenths))throw Error("熱量超出安全範圍");
     input.calorieTenths=tenths;
    }
   }catch(e){notify(e.message,true);return;}
   busy=true;submit.disabled=true;
   try{
    const houseId=info.houseId;
    const reply=await api("enterprise/manufacture",{houseId,action:"preview",input});
    const p=reply.enterpriseResult,q=p.quote;
    if(!p.canProduce)throw Error("本日已完成生產");
    const confirmation=p.name+" "+p.sequence+"\n"+Object.entries(q.stats).map(([k,v])=>(statLabels[k]??k)+" "+v).join("、")+"\n熱量 "+q.calories+" kcal；庫存 "+q.stock+"；耐久 "+q.durability+"；原價 "+money(q.price)+"；間隔 "+q.intervalMinutes+" 分鐘。\n確認生產？";
    if(!window.confirm(confirmation))return;
    makePending={houseId,action:"produce",input,signature:p.signature};
    await finishManufacturing(makePending);
   }catch(e){notify(e.message,true);}finally{busy=false;render();renderVisit();}
  });
  section.append(submit);root.append(section);
 }
 function renderResale(root){
  const current=view;
  root.append(node("p",current.owner?"販賣及私人倉庫 "+current.items.length+" / "+current.listingLimit:"闇市：每項商品按整件移轉。"));
  const reload=button("重新訪問");reload.disabled=busy;reload.addEventListener("click",()=>open(current.houseId,"resale"));root.append(reload);
  for(const item of current.items){
   const row=node("section");
   row.append(node("h4",item.name+(item.storage?"（倉庫品）":"")),node("p",item.category+"｜剩餘 "+item.durability+item.unit+"｜"+money(item.price)));
   const f=item.fields;
   const statIndices=[2,3,4,5,6,7,8,10,11,12,13,14,15,16,18,19,20];
   row.append(node("p",Object.values(statLabels).map((label,i)=>label+" "+(f[statIndices[i]]||"0")).join("、")));
   row.append(node("p","熱量 "+(f[25]||"0")+" kcal；間隔 "+(f[23]||"0")+" 分鐘；"+(f[29]||"")));
   const pay=select(paymentOptions()),buy=button(current.owner?"領回（免費）":"購買");
   buy.disabled=busy;
   buy.addEventListener("click",()=>{
    if(!window.confirm(current.owner?"確認領回 "+item.name+"？":"確認購買 "+item.name+"，支付 "+money(item.price)+"？"))return;
    operate({action:"buy",listingId:item.id,...(current.owner?{payment:"cash"}:paymentData(pay.value))});
   });
   if(!current.owner)row.append(field("付款",pay));row.append(buy);root.append(row);
  }
  if(!current.owner)return;
  root.append(node("h3","上架／寄存持有物"),node("p","一般已支援物品可整件轉移；原版匯入與特殊權威物品尚未接通。"));
  if(!current.sources.length){root.append(node("p","目前沒有符合條件的持有物。"));return;}
  const source=select(current.sources.map(x=>[String(x.itemId),x.name+"（"+x.remaining+x.unit+"，原價 "+money(x.price)+"）"]));
  const price=node("input");price.type="number";price.min="0";price.step="1";price.placeholder="留空沿用原價";
  for(const [action,label] of [["list","上架販賣"],["store","存入私人倉庫"]]){
   const submit=button(label);submit.disabled=busy||current.items.length>=current.listingLimit;
   submit.addEventListener("click",()=>{
    const n=price.value===""?0:Number(price.value);
    if(!Number.isSafeInteger(n)||n<0){notify("請輸入非負整數價格。",true);return;}
    if(window.confirm("確認"+label+"？物品將離開目前持有欄。"))operate({action,itemId:Number(source.value),price:n});
   });
   if(action==="list")root.append(field("持有物",source),field("販賣價",price));
   root.append(submit);
  }
 }
 function renderBoard(root){
  const b=view.board,section=node("section");
  section.append(node("h3","公司留言板與役員"),node("p","役員 "+b.officers.length+" / "+b.officerLimit+"："+b.officers.map(o=>o.name).join("、")+(b.unread?"（有新留言）":"")));
  const read=button("讀取留言板");read.disabled=busy;read.addEventListener("click",()=>operate({action:"board-open"}));section.append(read);
  for(const [board,posts] of [["public",b.public],["member",b.member]]){
   if(posts===null)continue;
   section.append(node("h4",board==="public"?"來訪者留言板":"會員留言板"));
   for(const post of posts){
    const row=node("div"),labels={join:"入會申請中",leave:"退會申請中",accepted:"已受理",dismissed:"退會指定"};
    row.append(node("p",post.seq+"｜"+post.authorName+(post.status?"｜"+(labels[post.status]??post.status):"")),node("p",post.body));
    if(view.owner){
     if(["join","leave"].includes(post.status)){
      const approve=button(post.status==="join"?"核准入會":"核准退會");approve.disabled=busy;
      approve.addEventListener("click",()=>operate({action:"board-approve",board,seq:post.seq}));row.append(approve);
     }
     const del=button("刪除留言");del.disabled=busy;del.addEventListener("click",()=>{if(window.confirm("確認刪除留言？"))operate({action:"board-delete",board,seq:post.seq});});row.append(del);
    }
    section.append(row);
   }
   const message=node("textarea");message.rows=3;message.maxLength=1000;
   const options=[["","一般留言"]];
   if(board==="public"&&b.canJoin)options.push(["join","入會申請"]);
   if(board==="member"&&b.canLeave)options.push(["leave","退會申請"]);
   const status=select(options),send=button("送出留言");send.disabled=busy;
   send.addEventListener("click",()=>operate({action:"board-post",board,body:message.value,status:status.value}));
   section.append(field("留言",message),field("類型",status),send);
  }
  if(view.owner&&b.officers.length>1){
   const target=select(b.officers.filter(o=>o.id!==b.ownerId).map(o=>[String(o.id),o.name])),message=node("textarea");message.rows=2;message.maxLength=1000;
   const dismiss=button("指定退會");dismiss.disabled=busy;
   dismiss.addEventListener("click",()=>{if(window.confirm("確認指定該役員退會？"))operate({action:"board-dismiss",targetId:Number(target.value),body:message.value});});
   section.append(field("役員",target),field("退會公告",message),dismiss);
  }
  root.append(section);
 }
 el("enterprise-visit-close").addEventListener("click",close);
 return {renderBuild,renderVisit,makeRemodelForm,open,close};
}
