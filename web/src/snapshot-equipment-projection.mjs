// Snapshot only; shop availability and all equipment mutations remain in the caller/domain.
export function projectSnapshotEquipment({db,listEquipmentItems,listEquipmentTransactions},user,updated,equipmentAvailable,equipmentCatalog){
  return {
    equipmentAvailable,equipmentGoods:equipmentAvailable?equipmentCatalog:[],
    equipmentItems:updated?listEquipmentItems(db,user.id):[],
    equipmentTransactions:updated?listEquipmentTransactions(db,user.id):[],
  };
}
