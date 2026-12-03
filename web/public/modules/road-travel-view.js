// Display only; getState preserves the original live state read at click time.
export function renderRoadTravelView({state,el,displayRetailItemName,roadTravelBusy,updateRoadCountdown,startRoadJourney,finishRoadJourney,getState}){
  if(!state?.character)return;
  const info=state.roadTravel??{},pending=info.pending??null;
  const destination=el("road-travel-to"),vehicle=el("road-travel-vehicle");
  const prevDestination=destination.value,prevVehicle=vehicle.value;
  destination.replaceChildren();
  for(const town of state.towns){
    const option=document.createElement("option");
    option.value=String(town.id);option.textContent=town.name;
    option.disabled=town.id===state.character.townId;
    destination.append(option);
  }
  destination.value=state.towns.some(t=>String(t.id)===prevDestination&&
    t.id!==state.character.townId)?prevDestination:
    String(state.towns.find(t=>t.id!==state.character.townId)?.id??"");
  vehicle.replaceChildren();
  const foot=document.createElement("option");
  foot.value="walk";foot.textContent="徒步（原版10秒，可鍛鍊）";vehicle.append(foot);
  const bus=document.createElement("option");
  bus.value="bus";
  bus.textContent="巴士（原版"+info.busFare+"元、"+info.busSeconds+"秒、不會事故或迷路）";
  vehicle.append(bus);
  for(const item of info.choices??[]){
    const option=document.createElement("option");
    option.value=String(item.sourceLine);
    option.textContent=displayRetailItemName(item.name)+"（"+
      (item.origin==="retail"?(item.category==="ギフト"?"百貨禮品":"百貨"):
        item.origin==="coupon"?"優惠券":"寶箱")+"、"+
      item.seconds+"秒、耐久 "+item.remaining+"）";
    vehicle.append(option);
  }
  vehicle.value=([...vehicle.options].some(x=>x.value===prevVehicle))?prevVehicle:"walk";
  destination.disabled=Boolean(pending)||roadTravelBusy;
  vehicle.disabled=Boolean(pending)||roadTravelBusy;
  destination.onchange=updateRoadCountdown;
  vehicle.onchange=updateRoadCountdown;
  const start=el("road-travel-start"),arrive=el("road-travel-arrive");
  start.onclick=()=>{
    const to=Number(destination.value),vehicleValue=vehicle.value;
    if(Number.isInteger(to)&&to!==getState().character.townId)
      startRoadJourney(to,vehicleValue);
  };
  arrive.onclick=()=>{if(info.pending)finishRoadJourney(info.pending.id);};
  const history=el("road-travel-history");
  history.replaceChildren();
  const rounds=info.history??[];
  if(!rounds.length){
    const p=document.createElement("p");p.className="small";
    p.textContent="尚無已完成的公路旅程。";history.append(p);
  }else{
    const list=document.createElement("ol");list.className="health-event-list";
    for(const trip of rounds){
      const li=document.createElement("li");
      li.textContent=new Date(trip.completedAt).toLocaleString("zh-TW")+
        "｜"+(state.towns.find(x=>x.id===trip.fromTownId)?.name??trip.fromTownId)+
        " → "+(state.towns.find(x=>x.id===trip.toTownId)?.name??trip.toTownId)+
        "｜"+(trip.byBus?"巴士":displayRetailItemName(trip.vehicleName))+
        " "+trip.seconds+"秒"+(trip.byBus?"｜車資"+trip.farePaid+"元":"")+
        (trip.accident?(trip.durabilityAfter===null?"｜事故未扣耐久":"｜事故耐久−1"):"")+
        (trip.rerouted?"｜事故加迷路，四城重新抽選"+
          (trip.toTownId===trip.requestedToTownId?"（剛好原地）":"（實際改道）"):
          trip.lost?"｜觸發迷路但未改道":"");
      list.append(li);
    }
    history.append(list);
  }
  updateRoadCountdown();
}
