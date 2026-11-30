// Read-only city hall projection of the shared source news; never treat text as HTML.
const symbols={"恋人":"♥","結婚":"♥","出産":"●","男出産":"♂","女出産":"♀","就職":"◎","別れ":"♥"};
export function displayTownNews(row,jobName=x=>x){
 const {names,child,job}=row.details??{};
 if(!Array.isArray(names)||names.length!==2)return row.originalMessage;
 const pair=names.join(" 與 ");
 switch(row.category){
 case "恋人":return pair+" 成為戀人了。";
 case "結婚":return pair+" 結婚了。";
 case "別れ":return pair+" 分開了。";
 case "男出産":case "女出産":case "出産":return pair+" 生下"+(row.category==="男出産"?"健康的男孩":row.category==="女出産"?"可愛的女孩":"孩子")+"，取名為「"+child+"」。";
 case "就職":return pair+" 的孩子「"+child+"」已自立，成為"+jobName(job)+"。";
 default:return row.originalMessage;
 }
}
export function newsMinute(ms,timeZone){
 const p=Object.fromEntries(new Intl.DateTimeFormat("en-CA",{timeZone,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(ms).map(x=>[x.type,x.value]));
 return p.year+"/"+p.month+"/"+p.day+" "+p.hour+":"+p.minute;
}
export function createTownNewsUI({getState,api,displayJobName}){
 const el=id=>document.getElementById(id);
 let scope=null,version=0,readVersion=0,suspended=false;
 function sync(){
  const s=getState(),next=!suspended&&s?.character&&!s.onsen?.active?s.enterpriseReceiptScope:null;
  if(next===scope)return;
  scope=next;version++;el("town-news-list").replaceChildren();el("town-news-status").textContent="請更新城鎮新聞。";
 }
 function suspend(){suspended=true;sync();}
 function resume(){suspended=false;sync();}
 async function open(){
  sync();if(!scope)return;
  const v=version,n=++readVersion;
  try{
   const {news}=await api("town/news");if(v!==version||n!==readVersion)return;
   const list=el("town-news-list");list.replaceChildren();
   for(const row of news){
    const line=document.createElement("p");
    line.textContent=newsMinute(row.createdAt,getState().gameTimeZone||"Asia/Taipei")+" "+(symbols[row.category]??"●")+" "+displayTownNews(row,j=>displayJobName(j,getState().jobs));
    list.append(line);
   }
   el("town-news-status").textContent=news.length?"最近 "+news.length+" 則新聞。":"目前沒有城鎮新聞。";
  }catch(e){if(v===version&&n===readVersion)el("town-news-status").textContent=e.message;}
 }
 el("town-news-refresh").addEventListener("click",open);
 return {sync,open,suspend,resume};
}
