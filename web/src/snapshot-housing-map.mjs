// Housing/map read projection at the original pre-tax snapshot position; no new data authority.
export function projectSnapshotHousingMap({db,listHouses,getHouseSaleQuote,houseCatalog,publicTownMap,MODE},user,updated){
  const ownedHouses = updated ? listHouses(db, user.id).map(h => ({
    ...h, saleRefund: getHouseSaleQuote(houseCatalog, h.townId).refund
  })) : [];
  const townHouses = updated ? listHouses(db).filter(h => h.townId === updated.townId) : [];
  const map = updated ? publicTownMap(db, updated.townId, MODE === "solo") : null;
  if (map) for (const house of townHouses) {
    const cell = map.cells[house.row * 16 + house.column];
    if (cell && cell.raw === "webhouse_" + house.id + "=" + house.originalPlot) {
      cell.label = house.name + "（屋主：" + house.ownerName + "）";
      cell.image = house.image;
      cell.category = "house";
      cell.houseId = house.id;
    }
  }
  return {ownedHouses,townHouses,map};
}
