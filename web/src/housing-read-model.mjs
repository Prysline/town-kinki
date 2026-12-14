import { TOWNS } from "./engine.mjs";

export function listHouses(db, ownerUserId = null) {
  const query = "SELECT h.id,h.owner_user_id,h.town_id,h.row_num,h.column_num,h.name,h.image,h.interior_rank,h.purchase_price,h.original_plot,h.created_at,c.name AS owner_name FROM houses h JOIN characters c ON c.user_id=h.owner_user_id";
  const records = ownerUserId === null
    ? db.prepare(query + " ORDER BY h.town_id,h.id").all()
    : db.prepare(query + " WHERE h.owner_user_id=? ORDER BY h.id").all(ownerUserId);
  return records.map(h => ({
    id: h.id, ownerUserId: h.owner_user_id, ownerName: h.owner_name,
    townId: h.town_id, townName: TOWNS[h.town_id]?.name ?? "未知城鎮",
    row: h.row_num, column: h.column_num, location: "ABCDEFGHIJKL"[h.row_num] + (h.column_num + 1),
    name: h.name, image: h.image, interiorRank: h.interior_rank,
    purchasePrice: h.purchase_price, originalPlot: h.original_plot, builtAt: h.created_at
  }));
}

export function listHouseEvents(db, userId, limit = 20) {
  if (!Number.isSafeInteger(userId) || userId < 1) throw new Error("無效的玩家");
  const capped = Number.isSafeInteger(limit) ? Math.max(1, Math.min(limit, 50)) : 20;
  return db.prepare(
    "SELECT id,house_id,event_type,town_id,row_num,column_num,house_name,image,amount,created_at FROM house_events WHERE user_id=? ORDER BY id DESC LIMIT ?"
  ).all(userId, capped).map(row => ({
    id: row.id, houseId: row.house_id, action: row.event_type,
    townId: row.town_id, townName: TOWNS[row.town_id]?.name ?? "未知城鎮",
    location: "ABCDEFGHIJKL"[row.row_num] + (row.column_num + 1),
    houseName: row.house_name, image: row.image,
    amount: row.amount, occurredAt: row.created_at
  }));
}

export function listHouseRemodelEvents(db, userId, limit = 20) {
  if (!Number.isSafeInteger(userId) || userId < 1) throw new Error("無效的玩家");
  const capped = Number.isSafeInteger(limit) ? Math.max(1, Math.min(limit, 50)) : 20;
  return db.prepare(
    "SELECT id,house_id,town_id,row_num,column_num,old_image,new_image,old_interior_rank,new_interior_rank,amount,created_at FROM house_remodel_events WHERE user_id=? ORDER BY id DESC LIMIT ?"
  ).all(userId,capped).map(row => ({
    id:row.id,houseId:row.house_id,townId:row.town_id,
    townName:TOWNS[row.town_id]?.name ?? "未知城鎮",
    location:"ABCDEFGHIJKL"[row.row_num] + (row.column_num + 1),
    oldImage:row.old_image,newImage:row.new_image,
    oldInteriorRank:row.old_interior_rank,newInteriorRank:row.new_interior_rank,
    amount:row.amount,occurredAt:row.created_at
  }));
}

