// f17 can be repriced by the original resale shop. Only direct Web purchases
// have an unchanged purchase price by construction; an older transferred row
// with no saved provenance is not evidence of its original price.
export function carryInventorySourcePrice(row,fields){
  if(row.resale_source_price!=null)return row.resale_source_price;
  if(!["__web_retail__","__web_store__"].includes(row.original_id))return null;
  const price=fields[17];
  return /^\d+$/.test(price)&&Number.isSafeInteger(Number(price))?Number(price):null;
}
