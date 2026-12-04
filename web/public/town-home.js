// 依原始 unit.pl 與 town-map.mjs 的建築代碼導航，沒有移植的功能不冒充已支援。
export const FACILITY_PANELS=Object.freeze({
  "斡旋":"family-panel",
  "役場":"town-news-panel",
  "銀行":"bank-panel",
  "株":"stock-panel",
  "病院":"hospital-panel",
  "温泉":"onsen-panel",
  "競馬":"horse-race-panel",
  "職安":"jobs-panel",
  "教室":"classroom-panel",
  "食堂":"dining-panel",
  "食堂２":"dining-panel",
  "デパ":"retail-panel",
  "デパ2":"retail-panel",
  "自販機":"vending-panel",
  "装備屋":"equipment-panel",
  "Ｂリーグ":"b-league-panel",
  "キャラ":"c-league-panel",
  "ギフト屋":"gift-panel",
  "リサイ":"recycle-panel",
  "クーポン":"event-panel",
  "釣り":"fishing-panel",
  "販売1":"fishing-panel",
  "合成":"crafting-panel",
  "ゲーセン":"arcade-dice-panel",
  "おばちゃん":"osaka-panel",
  "おばちゃん強":"osaka-panel",
  "問屋":"wholesale-panel",
  "建築":"housing-panel"
});
const BUILDABLE=new Set(["空地","空地2","空地3","空地4"]);
export function townCellAction(cell) {
  if(!cell||typeof cell!=="object")return {kind:"inspect"};
  if(Number.isSafeInteger(cell.houseId)&&cell.houseId>0)
    return {kind:"house",houseId:cell.houseId};
  if(BUILDABLE.has(cell.key))return {kind:"build",panelId:"housing-panel"};
  if(cell.key==="駅")return {kind:"station"};
  if(Object.hasOwn(FACILITY_PANELS,cell.key))
    return {kind:"facility",panelId:FACILITY_PANELS[cell.key]};
  if(["facility","transport","house"].includes(cell.category))
    return {kind:"unavailable"};
  return {kind:"inspect"};
}
