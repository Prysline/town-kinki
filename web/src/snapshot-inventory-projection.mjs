// Preserve read order and the separate visible-list / capacity contracts of the original snapshot.
export function projectSnapshotInventory({db,getTreatmentQuote,hasActiveHealthInsurance,inventoryOverview,insuranceItem,listInsurancePurchases,listLegacyInventoryItems,retailItemDetails,inventorySlotUsage},user,updated,now){
  return {
    hospital: updated ? getTreatmentQuote(updated,hasActiveHealthInsurance(db,user.id,insuranceItem,now)) : null,
    insurance: updated ? inventoryOverview(db,user.id,insuranceItem,now) : null,
    insurancePurchases: updated ? listInsurancePurchases(db,user.id) : [],
    legacyInventory: updated ? listLegacyInventoryItems(db,user.id,50,retailItemDetails,now) : [],
    inventoryCapacity: updated ? inventorySlotUsage(db,user.id,now) : null,
  };
}
