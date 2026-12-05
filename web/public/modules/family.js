import {profileLabels as labels,displayProfileValue,displayDateTitle,displayDateMessage} from "./family-display.js";
// SC-02 browser adapter. Rules, clock, cost and consent remain server-authoritative.
export function createFamilyUI({getState,setState,api,render,notify,money,statLabels,displayRetailItemName,displayJobName}){
 const el=id=>document.getElementById(id),node=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
 const kinds={lover:"戀人",spouse:"配偶",affair:"婚外交往","lover-accepted":"接受告白","spouse-accepted":"接受求婚",naming:"子女命名"};
 let scope=null,pending=null,busy=false,version=0,readVersion=0,query={},suspended=false;
 const storageKey=()=> "town-family-pending-"+scope;
 function retryState(){el("family-retry").hidden=!pending;el("family-retry").disabled=busy;}
 function sync(){
  const s=getState(),next=!suspended&&s?.mode==="multi"&&s?.character?s.enterpriseReceiptScope:null;
  el("family-panel").hidden=!next;el("home-family").hidden=!next;
  if(next===scope)return;
  scope=next;version++;pending=null;busy=false;query={};
  el("family-content").replaceChildren();el("family-status").textContent="請讀取媒合所。";
  if(scope)try{pending=JSON.parse(sessionStorage.getItem(storageKey())||"null");}catch{}
  retryState();
 }
 function suspend(){suspended=true;sync();}
 function resume(){suspended=false;sync();}
 function remember(v){pending=v;try{if(v)sessionStorage.setItem(storageKey(),JSON.stringify(v));else sessionStorage.removeItem(storageKey());}catch{}retryState();}
 function field(parent,label,values,value=""){const l=node("label",label+" "),s=node("select");s.dataset.familyField=label;for(const [v,title] of values){const o=node("option",title);o.value=String(v);s.append(o);}s.value=String(value);l.append(s);parent.append(l);return s;}
 function input(parent,label,value="",max=1000){const l=node("label",label+" "),i=node("input");i.dataset.familyInput=label;i.maxLength=max;i.value=value;l.append(i);parent.append(l);return i;}
 function button(parent,title,fn,disabled=false){const n=node("button",title);n.type="button";n.dataset.familyButton=title;n.disabled=disabled;n.addEventListener("click",fn);parent.append(n);return n;}
 function section(parent,title){const s=node("section");s.className="family-section";s.dataset.familySection=title;s.append(node("h3",title));parent.append(s);return s;}
 function gift(parent){return field(parent,"附禮", [["","不附禮"],...((getState().couponBalance??0)>0?[["coupon","優惠券（1 張）"]]:[]),...(getState().giftSources??[]).filter(g=>g.canSend===true).map(g=>[g.sourceLine,displayRetailItemName(g.name)])]);}
 function payment(parent){return field(parent,"付款", [["cash","現金"],...(getState().classroomCreditCards??[]).map(c=>["credit:"+c.sourceLine,displayRetailItemName(c.name)+"（銀行付款）"])],"cash");}
 function pay(s){return s.value==="cash"?{payment:"cash"}:{payment:"credit",cardSourceLine:Number(s.value.split(":")[1])};}
 function giftArgs(s){return s.value==="coupon"?{giftCoupon:true}:s.value?{giftSourceLine:Number(s.value)}:{};}
 function inviteForm(parent,target,kind){const msg=input(parent,kind==="spouse"?"求婚內容":"告白內容"),g=gift(parent);button(parent,kind==="spouse"?"寄出求婚":"寄出告白",()=>write({action:"invite",kind,target,message:msg.value,...giftArgs(g)}));}
 async function open(q=query){
  sync();if(!scope)return;
  const v=version,n=++readVersion;query=q;
  try{const o=await api("family/overview?"+new URLSearchParams(q));if(v!==version||n!==readVersion)return;draw(o);el("family-status").textContent="已讀取媒合所。";}catch(e){if(v===version&&n===readVersion)notify(e.message,true);}
 }
 async function write(args,retry=false){
  sync();if(!scope||busy)return;
  if(pending&&!retry){notify("上一筆家庭操作尚待確認，請先重送原請求。",true);return;}
  const v=version,body=retry?pending:{...args,requestId:crypto.randomUUID()};if(!body)return;
  busy=true;remember(body);
  try{
   const result=await api("family/action",body);if(v!==version)return;
   remember(null);setState(result);render();await open();
   if(v!==version)return;
   if(body.action.startsWith("rank-"))drawRanking(result.familyResult);
   notify("家庭操作完成。");
  }catch(e){if(v!==version)return;if(e.status===400||e.status===401||e.status===403)remember(null);notify(e.message,true);}
  finally{if(v===version){busy=false;retryState();}}
 }
 function draw(o){
  const root=el("family-content");root.replaceChildren();root.append(node("p","登錄需要 LOVE "+o.needLove+"；交往上限 "+o.maxPartners+" 人。"));
  const reg=section(root,"本人媒合資料"),fields={};
  for(const [k,vs] of Object.entries(o.options))fields[k]=field(reg,labels[k]??k,vs.map(v=>[v,displayProfileValue(k,v)||"未填寫"]),o.ownProfile?.[k]??"");
  const comment=input(reg,"留言",o.ownProfile?.comment??"");
  button(reg,"登錄／更新",()=>write({action:"register",input:{...Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,v.value])),comment:comment.value}}),!o.canRegister);
  if(o.ownProfile)button(reg,"刪除登錄",()=>{if(confirm("確定刪除媒合登錄？"))write({action:"delete-profile"});});
  const dir=section(root,"媒合名冊"),name=input(dir,"精確姓名",query.name??"",40),filters={};
  for(const [k,vs] of Object.entries(o.options))filters[k]=field(dir,labels[k]??k,vs.map(v=>[v,displayProfileValue(k,v)||"不限"]),query[k]??"");
  button(dir,"搜尋",()=>open({name:name.value,...Object.fromEntries(Object.entries(filters).map(([k,v])=>[k,v.value])),page:0}));dir.append(node("p","符合 "+o.totalProfiles+" 人"));
  for(const p of o.profiles){const box=section(dir,p.name);box.append(node("p",Object.keys(o.options).map(k=>(labels[k]??k)+"："+(displayProfileValue(k,p[k])||"未填寫")).join("｜")),node("p","職業："+displayJobName(p.job,getState().jobs)+"｜登錄資產："+money(p.assets)),node("p",p.comment));if(o.canRegister&&o.ownProfile)inviteForm(box,p.userId,"lover");}
  if(o.page>0)button(dir,"上一頁",()=>open({...query,page:o.page-o.pageSize}));if(o.page+o.pageSize<o.totalProfiles)button(dir,"下一頁",()=>open({...query,page:o.page+o.pageSize}));
  const relations=section(root,"交往與婚姻");
  for(const r of o.relations){const box=section(relations,r.partnerName+"（"+kinds[r.kind]+"）");box.append(node("p","回憶："+r.memories.join("／")+"；合計 "+r.total),node("p","上次："+displayDateMessage(r.lastMessage)+"｜前次："+displayDateMessage(r.previousMessage)),node("p","下次約會："+new Date(r.nextDate*1000).toLocaleString("zh-TW",{timeZone:getState().gameTimeZone||"Asia/Taipei"})));
   const date=field(box,"約會項目",o.dates.map(d=>[d.name,displayDateTitle(d.name)+"｜"+money(d.cost)+"｜"+d.hours+" 小時｜回憶 "+d.memories.join("/")]),o.dates[0]?.name),p=payment(box);button(box,"邀約",()=>write({action:"date",relationId:r.id,name:date.value,...pay(p)}),!r.canDate);
   if(r.canPropose)inviteForm(box,r.partnerId,"spouse");button(box,"分手／離婚",()=>{if(confirm("確定結束關係？原版會移除共同子女。"))write({action:"break",relationId:r.id});});
  }
  const children=section(root,"子女");
  for(const c of o.children){const box=section(children,c.name||"尚未命名");box.append(node("p","另一親方："+c.otherParent+"｜"+c.age+" 歲｜"+c.height+" cm｜"+c.weight+" kg｜總能力 "+c.total+(c.independent?"｜已獨立："+displayJobName(c.job,getState().jobs):"")));
   if(c.canName)box.append(node("p","請從本人命名通知操作。"));
   if(c.name&&!c.independent){const k=field(box,"教育能力",Object.keys(c.stats).map(k=>[k,statLabels[k]??k]),Object.keys(c.stats)[0]),a=field(box,"投入量",o.educationAmounts.map(v=>[v,String(v)]),o.educationAmounts[0]),p=payment(box);button(box,"教育",()=>write({action:"educate",childId:c.id,key:k.value,amount:Number(a.value),...pay(p)}),!c.canCare);
    const food=field(box,"餵食",[["","請選擇食物"],...(o.feedingFoods??[]).map(f=>[f.name,displayRetailItemName(f.name)+"（"+f.rows+" 列）"])]);button(box,"餵食",()=>{if(food.value)write({action:"feed",childId:c.id,name:food.value});},!c.canCare||!o.feedingFoods?.length);
    const f=input(box,"聯絡欄一",c.contact1??""),s=input(box,"聯絡欄二",c.contact2??"",25);button(box,"更新聯絡欄",()=>write({action:"contact",childId:c.id,first:f.value,second:s.value}));}
  }
  children.append(node("p","餵食以本人持有的原版食物名稱選擇，所有同名有效列各餵食一次。"));
  const ranking=section(root,"原版排行");button(ranking,"情侶排行",()=>write({action:"rank-couples"}));button(ranking,"子女排行",()=>write({action:"rank-children"}));ranking.append(node("div"));ranking.lastChild.id="family-ranking";
 }
 function drawRanking(r){const box=el("family-ranking");if(!box||!r)return;box.replaceChildren();if(r.couples){for(const c of r.couples)box.append(node("p",c.names.join(" ＆ ")+"｜"+kinds[c.kind]+"｜"+c.total+"｜"+c.memories.join("/")));for(const [i,rows] of r.topMemories.entries())box.append(node("p","回憶 "+(i+1)+" 前三："+rows.map(c=>c.names.join("＆")).join("、")));}else for(const [group,rows] of Object.entries(r.groups??{})){box.append(node("h4",({preschool:"幼兒",primary:"小學",middle:"中學",high:"高中",adult:"成人",senior:"高齡"})[group]));for(const c of rows)box.append(node("p",c.name+"｜"+c.parents.join("＆")+"｜"+c.age+" 歲｜"+c.total+"｜"+displayJobName(c.job,getState().jobs)));}}
 function mailActions(parent,m){if(m.type!=="family")return;parent.append(node("p","家庭通知："+(kinds[m.familyKind]??m.familyKind)));if(m.direction!=="inbox")return;
  if(["lover","spouse"].includes(m.familyKind)){const msg=input(parent,"回覆"),g=gift(parent);button(parent,"接受",()=>write({action:"accept",inviteId:m.familySubjectId,message:msg.value,...giftArgs(g)}));}
  if(m.familyKind==="naming"){const name=input(parent,"子女姓名","",20);button(parent,"命名",()=>write({action:"name",childId:m.familySubjectId,name:name.value}));button(parent,"拒絕命名",()=>{if(confirm("確定拒絕？子女將移除。"))write({action:"name",childId:m.familySubjectId,decline:true});});}
 }
 el("family-refresh").addEventListener("click",()=>open());el("family-retry").addEventListener("click",()=>write(null,true));return {sync,open,mailActions,suspend,resume};
}
