// Navigation presentation/keyboard only. app.js remains the sole active-tab and player-state owner.
export function applyProfileSelection({el,PROFILE_VIEWS,setActive,updateCompactVisibility},name,{focus=false}={}) {
  if(!PROFILE_VIEWS.includes(name))return false;
  setActive(name);
  for(const key of PROFILE_VIEWS){
    const selected=key===name;
    const tab=el("profile-tab-"+key);
    tab.setAttribute("aria-selected",String(selected));
    tab.tabIndex=selected?0:-1;
    const panelId={status:"player-summary",inventory:"inventory-panel",attributes:"attributes-panel"}[key];
    el(panelId).hidden=!selected;
  }
  if(focus)el("profile-tab-"+name).focus({preventScroll:true});
  updateCompactVisibility();
  return true;
}

export function applyFacilitySelection({el,FACILITY_TAB_NAMES,setActive},name,{focusTab=false,scroll=false}={}) {
  if(!FACILITY_TAB_NAMES.includes(name))return false;
  setActive(name);
  for(const key of FACILITY_TAB_NAMES){
    const tab=el("facility-tab-"+key);
    const pane=el("facility-pane-"+key);
    const selected=key===name;
    tab.setAttribute("aria-selected",String(selected));
    tab.tabIndex=selected?0:-1;
    pane.hidden=!selected;
  }
  const active=el("facility-tab-"+name);
  if(focusTab)active.focus({preventScroll:true});
  if(scroll)el("facility-tabs").scrollIntoView({behavior:"smooth",block:"start"});
  return true;
}

export function nextNavigationTabIndex(names,active,key){
  const index=names.indexOf(active);
  return key==="Home"?0:key==="End"?names.length-1:
    (index+(key==="ArrowRight"?1:-1)+names.length)%names.length;
}
