// Display only: original pending requests, API, confirmation and game state remain in app.js.
export function renderCraftingView({state,el,text,displayRetailItemName,displayRetailItemCategory,submitCrafting}){
  if(!state?.character)return;
  const info=state.crafting??{};
  text("crafting-status",info.available?
    "合成屋已開放。僅能使用本人持有材料，製作手續費為 0 元。":
    "目前城鎮沒有「合成」建築；可在單機地圖編輯器放置原版合成屋。");
  const recipes=info.recipes??[];
  const list=el("crafting-recipes");list.replaceChildren();
  for(const recipe of recipes){
    const tile=document.createElement("article");tile.className="training-tile";
    const title=document.createElement("strong");
    title.textContent=displayRetailItemName(recipe.name)+"（"+displayRetailItemCategory(recipe.category)+"，每組 "+recipe.durability+" 回）";
    const materials=document.createElement("p");materials.className="small";
    materials.textContent="需要："+recipe.ingredients.map(i=>displayRetailItemName(i.name)+" "+i.quantity+
      " 回（持有 "+i.owned+" 回）").join("＋");
    const count=document.createElement("p");count.className="small";
    count.textContent="最多可製作 "+recipe.maxBatches+" 組"+
      (recipe.sourceAnomaly?"｜原始配方多餘冒號已依 Perl 實際解析方式處理":"");
    tile.append(title,materials,count);list.append(tile);
  }
  const select=el("crafting-select"),previous=select.value;
  select.replaceChildren();
  for(const recipe of recipes){
    const option=document.createElement("option");
    option.value=recipe.key;
    option.textContent=displayRetailItemName(recipe.name)+"（可製作 "+recipe.maxBatches+" 組）";
    option.disabled=recipe.maxBatches===0;
    select.append(option);
  }
  const available=recipes.filter(x=>x.maxBatches>0);
  if(available.length){
    select.value=available.some(r=>r.key===previous)?previous:available[0].key;
  }
  select.disabled=!info.available||!available.length;
  const qty=el("crafting-quantity"),submit=el("crafting-submit");
  function update(){
    const recipe=recipes.find(x=>x.key===select.value);
    const max=recipe?.maxBatches??0;
    qty.max=String(max||1);
    const current=Number(qty.value);
    if(!Number.isSafeInteger(current)||current<1||current>max)
      qty.value="1";
    qty.disabled=!info.available||max===0;
    submit.disabled=!info.available||max===0;
  }
  select.onchange=update;
  qty.onchange=update;
  submit.onclick=()=>{
    const recipe=recipes.find(x=>x.key===select.value);
    const quantity=Number(qty.value);
    if(recipe&&Number.isSafeInteger(quantity)&&quantity>=1&&quantity<=recipe.maxBatches)
      submitCrafting(recipe,quantity);
  };
  update();
  const history=el("crafting-history");history.replaceChildren();
  if(!info.history?.length){
    const empty=document.createElement("p");empty.className="small";
    empty.textContent="尚無合成紀錄。";history.append(empty);
  }else{
    const ordered=document.createElement("ol");ordered.className="health-event-list";
    for(const item of info.history){
      const li=document.createElement("li");
      li.textContent=new Date(item.createdAt).toLocaleString("zh-TW")+
        "｜"+displayRetailItemName(item.name)+" × "+item.quantity+"（新增 "+item.addedDurability+" 回）";
      ordered.append(li);
    }
    history.append(ordered);
  }
}
