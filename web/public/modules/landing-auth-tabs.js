// U2b presentation only: no API, storage, credentials, or game-state authority.
const auth=document.getElementById("auth");
const nav=auth?.querySelector(".landing-auth-nav");
const tabs=[
  ["landing-login-link","landing-login-panel","login-form"],
  ["landing-register-link","landing-register-panel","register-form"]
].map(([tab,panel,form])=>({
  tab:document.getElementById(tab),panel:document.getElementById(panel),
  form:document.getElementById(form)
}));
if(auth&&nav&&tabs.every(({tab,panel,form})=>tab&&panel&&form)){
  const indexFromHash=()=>tabs.findIndex(({form})=>location.hash==="#"+form.id);
  let active=0;
  function select(index,{focus=false,updateHash=false}={}){
    active=index;
    tabs.forEach(({tab,panel},i)=>{
      const selected=i===index;
      tab.setAttribute("aria-selected",String(selected));
      tab.tabIndex=selected?0:-1;
      panel.hidden=!selected;
    });
    if(updateHash)history.replaceState(history.state,"",tabs[index].tab.hash);
    if(focus)tabs[index].tab.focus();
  }
  nav.setAttribute("role","tablist");
  nav.setAttribute("aria-orientation","horizontal");
  tabs.forEach(({tab,panel},i)=>{
    tab.setAttribute("role","tab");
    tab.setAttribute("aria-controls",panel.id);
    panel.setAttribute("role","tabpanel");
    panel.setAttribute("aria-labelledby",tab.id);
    // Activate before native fragment navigation and form focus.
    tab.addEventListener("click",event=>{
      if(event.button!==0||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
      select(i);
    });
    tab.addEventListener("keydown",event=>{
      if(event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return;
      let next;
      switch(event.key){
        case "ArrowRight": next=(i+1)%tabs.length;break;
        case "ArrowLeft": next=(i+tabs.length-1)%tabs.length;break;
        case "Home": next=0;break;
        case "End": next=tabs.length-1;break;
        case " ": event.preventDefault();select(i);location.hash=tab.hash;tabs[i].form.focus();return;
        default:return;
      }
      event.preventDefault();
      select(next,{focus:true,updateHash:true});
    });
  });
  select(Math.max(0,indexFromHash()));
  auth.dataset.authTabs="true";
  window.addEventListener("hashchange",()=>{
    const index=indexFromHash();
    if(!auth.hidden&&index>=0&&index!==active)select(index);
  });
  let wasHidden=auth.hidden,firstReveal=wasHidden;
  new MutationObserver(()=>{
    if(auth.hidden===wasHidden)return;
    wasHidden=auth.hidden;
    if(wasHidden){
      // The original app alone controls whether authentication is available.
      if(indexFromHash()>=0)history.replaceState(history.state,"",location.pathname+location.search);
      select(0);
    }else{
      select(firstReveal?Math.max(0,indexFromHash()):0);
      firstReveal=false;
    }
  }).observe(auth,{attributes:true,attributeFilter:["hidden"]});
}
