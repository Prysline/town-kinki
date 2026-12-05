// mothimonohanbai.cgi and motimono_hanbai.pl, distinct from recycle/wholesale.
const nat=n=>{if(!Number.isSafeInteger(n)||n<0)throw Error("販賣數值超出安全整數範圍");return n;};
export function parseResaleRules(basic,source,town){
 const read=(s,key)=>{const m=s.match(new RegExp("\\$"+key+"\\s*=\\s*['\"]?(\\d+)['\"]?\\s*;"));if(!m)throw Error("找不到原版販賣設定 "+key);return nat(Number(m[1]));};
 return Object.freeze({waitSeconds:read(basic,"uritobasi_kisei"),valueCap:read(basic,"uritobasi_jyougen"),listingLimit:read(source,"mothi_jougen"),inventoryLimit:read(town,"syoyuu_gendosuu"),receivedGiftLimit:read(town,"gift_gendo")});
}
export function prepareResaleFields(rules,fields,{remaining,nowSeconds,price=0,storage=false}){
 if(!Array.isArray(fields)||fields.length!==33||fields.some(f=>typeof f!=="string")||!fields[0]||!fields[1]||!["回","日"].includes(fields[22]))throw Error("原版持有物欄位不正確");
 if(!/^\d+$/.test(fields[30])||!/^\d+$/.test(fields[31])||!/^\d+$/.test(fields[17]))throw Error("原版販賣時間或價格格式不正確");
 const purchased=nat(Number(fields[30])),unitPrice=nat(Number(fields[31]));
 nat(nowSeconds);nat(remaining);nat(price);
 if(nowSeconds-purchased<rules.waitSeconds)throw Error("購入後未達販賣間隔");
 if(fields[22]==="日"&&nowSeconds-purchased<86400)throw Error("日耐久物品須經過完整一天");
 if(!remaining)throw Error("耐久已耗盡");
 const f=[...fields],gross=BigInt(unitPrice)*BigInt(remaining);
 const value=Number(gross>BigInt(rules.valueCap)?BigInt(rules.valueCap):gross);
 f[21]=String(remaining);f[30]=String(nowSeconds);f[31]=String(Math.floor(value/remaining));
 f[17]=String(price||nat(Number(fields[17])));
 if(f[0]==="ギフト商品")f[29]=f[29].split("。")[0]+"。";
 return {fields:f,price:Number(f[17]),storage:Boolean(storage),referenceValue:value};
}
// Original non-owner payment appears twice (mothimonohanbai.cgi L88–119).
// The displayed price is the complete transaction. Owner's -500 and +500 net zero.
export function quoteResalePurchase({price,owner,storage,payment}){
 nat(price);
 if(storage&&!owner)throw Error("倉庫品僅本人可領回");
 if(!["cash","credit"].includes(payment))throw Error("無效付款方式");
 return {cashDebit:owner||payment!=="cash"?0:price,bankDebit:owner||payment!=="credit"?0:price,sellerCredit:owner?0:price};
}
