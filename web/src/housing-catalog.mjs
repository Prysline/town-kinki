// Source catalog and quotes only: housing.mjs remains sole owner of housing transactions.
import { TOWNS } from "./engine.mjs";

export const INTERIOR_LABELS = Object.freeze(["A 級（四個內容欄位）","B 級（三個內容欄位）","C 級（兩個內容欄位）","D 級（一個內容欄位）"]);
export const MAX_NORMAL_HOUSES = 1;

function priceInWan(value) {
  const number = Number(value);
  if (!/^\d+$/.test(String(value)) || !Number.isSafeInteger(number) || !Number.isSafeInteger(number * 10000)) {
    return null; // 舊版存在超過 JS 安全整數範圍的天價紀念建築
  }
  return number;
}

export function parseHouseCatalog(townIni, commandSource) {
  const land = townIni.match(/@town_tika_hairetu\s*=\s*\(([^;]+)\);/);
  const images = townIni.match(/%ie_hash\s*=\s*\(([^;]+)\);/);
  const interior = townIni.match(/@housu_nedan\s*=\s*\(([^;]+)\);/);
  const limit = commandSource.match(/\$mochiie_max\s*=\s*(\d+)\s*;/);
  if (!land || !images || !interior || !limit) throw new Error("無法讀取原版建築設定");
  const listNumbers = text => [...text.matchAll(/['"]?(\d+)['"]?/g)].map(m => priceInWan(m[1]));
  const landWan = listNumbers(land[1]);
  const interiorWan = listNumbers(interior[1]);
  const legacyMaximumHouses = Number(limit[1]);
  if (landWan.length !== TOWNS.length || interiorWan.length !== 4 || landWan.some(v => v === null) || interiorWan.some(v => v === null)) {
    throw new Error("原版城鎮地價或室內費用無法辨識");
  }
  const houses = [];
  const matcher = /'([^']+)'\s*,\s*(?:'(\d+)'|(\d+))/g;
  for (const result of images[1].matchAll(matcher)) {
    const image = result[1];
    const amount = priceInWan(result[2] ?? result[3]);
    if (!/^house\/[A-Za-z0-9_-]+\.gif$/.test(image)) continue;
    houses.push({ id: image, image, priceWan: amount,
      supported: amount !== null });
  }
  if (!houses.length) throw new Error("原版住宅外觀資料無法讀取");
  return {
    landWan, interiorWan, legacyMaximumHouses,
    houses: houses.sort((a,b) => (a.priceWan ?? Infinity) - (b.priceWan ?? Infinity))
  };
}

export function getHouseQuote(catalog, townId, imageId, interiorRank, existingNormalHouses = 0) {
  if (!Number.isInteger(townId) || !TOWNS.some(t => t.id === townId)) throw new Error("不存在的城鎮");
  if (!Number.isInteger(interiorRank) || interiorRank < 0 || interiorRank >= 4) throw new Error("無效的房屋室內等級");
  const house = catalog.houses.find(item => item.id === imageId);
  if (!house || !house.supported) throw new Error("尚未支援的房屋外觀或價格");
  if (!Number.isInteger(existingNormalHouses) || existingNormalHouses < 0) throw new Error("無效的住宅數量");
  if (existingNormalHouses >= MAX_NORMAL_HOUSES) throw new Error("目前僅支援建造第一筆一般住宅");
  const landWan = catalog.landWan[townId];
  const appearanceWan = house.priceWan;
  const interiorWan = catalog.interiorWan[interiorRank];
  const totalWan = landWan + appearanceWan + interiorWan;
  const total = totalWan * 10000;
  if (!Number.isSafeInteger(total)) throw new Error("房屋價格超出目前支援範圍");
  return { townId, image: house.image, interiorRank, landWan, appearanceWan, interiorWan, totalWan, total };
}

export function publicHouseCatalog(catalog, townId, existingNormalHouses) {
  return {
    townId, landWan: catalog.landWan[townId],
    interiorOptions: INTERIOR_LABELS.map((label, index) => ({ rank:index, label, priceWan: catalog.interiorWan[index] })),
    designs: catalog.houses.map(item => ({ id: item.id, image: item.image, priceWan: item.priceWan, supported: item.supported })),
    canBuild: existingNormalHouses < MAX_NORMAL_HOUSES,
    maxNormalHouses: MAX_NORMAL_HOUSES,
    originalMaximumBuildings: catalog.legacyMaximumHouses
  };
}

export function getHouseSaleQuote(catalog, townId) {
  if (!Number.isInteger(townId) || !TOWNS.some(town => town.id === townId))
    throw new Error("不存在的城鎮");
  // original_house.cgi：出售僅退還城鎮土地地價，不退外觀與內裝。
  const landWan = catalog.landWan[townId];
  const refund = landWan * 10000;
  if (!Number.isSafeInteger(refund) || refund <= 0)
    throw new Error("土地退款金額無效");
  return { townId, landWan, refund };
}

export function getHouseRemodelQuote(catalog, house, options) {
  if (!house || !Number.isSafeInteger(house.id) || house.id < 1)
    throw new Error("找不到有效的住宅");
  if (!options || typeof options !== "object" || Array.isArray(options))
    throw new Error("無效的改裝選項");
  // 原版 house_change：空外觀與 99 級代表不修改；Web API 則統一使用 null。
  const imageChanged = options.image !== null;
  const interiorChanged = options.interiorRank !== null;
  if (!imageChanged && !interiorChanged) throw new Error("至少需要選擇一項改裝");
  const image = imageChanged ? catalog.houses.find(x => x.id === options.image) : null;
  if (imageChanged && (!image || !image.supported))
    throw new Error("尚未支援的房屋外觀或價格");
  // SQLite 原始列是 interior_rank；Web 公開的住宅物件是 interiorRank。
  const previousRank = house.interiorRank ?? house.interior_rank;
  const rank = interiorChanged ? options.interiorRank : previousRank;
  if (!Number.isInteger(previousRank) || previousRank < 0 || previousRank > 3 ||
      !Number.isInteger(rank) || rank < 0 || rank > 3)
    throw new Error("無效的房屋室內等級");
  const imageWan = imageChanged ? image.priceWan : 0;
  const interiorWan = interiorChanged ? catalog.interiorWan[rank] : 0;
  const totalWan = imageWan + interiorWan;
  const total = totalWan * 10000;
  if (!Number.isSafeInteger(total) || total <= 0)
    throw new Error("改裝費用超出目前支援範圍");
  return {
    image: imageChanged ? image.image : house.image,
    interiorRank: rank, oldImage: house.image,
    oldInteriorRank: previousRank,
    imageWan, interiorWan, totalWan, total
  };
}

