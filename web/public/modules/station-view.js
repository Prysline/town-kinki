export function renderTowns({state,el,text,money,action}) {
  const target = el("towns");
  target.replaceChildren();
  const fares=new Map((state.trainDestinations??[]).map(route=>[route.townId,route.fare]));
  text("station-status","從"+(state.towns.find(t=>t.id===state.character.townId)?.name??"目前城鎮")+
    "出發，依原版 station.cgi 的電車票價從現金支付；餘額不足時無法乘車。");
  for (const town of state.towns) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "town" + (town.id === state.character.townId ? " active" : "");
    const current=town.id===state.character.townId;
    const fare=fares.get(town.id);
    const affordable=Number.isSafeInteger(fare)&&state.character.money>=fare;
    button.disabled = current || !affordable || Boolean(state.roadTravel?.pending);
    const title = document.createElement("span");
    const hint = document.createElement("small");
    title.textContent = town.name;
    hint.textContent = current ? "目前所在地（不需搭車）" :
      !Number.isSafeInteger(fare) ? "暫無票價資訊" :
      "車票 "+money(fare)+(affordable?" · 搭乘電車":" · 現金不足");
    button.append(title, hint);
    button.addEventListener("click", () => action("move", { townId: town.id }));
    target.append(button);
  }
}
