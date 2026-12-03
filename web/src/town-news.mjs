// One shared town-wide news authority; original town_lib.pl::news_kiroku.
// Newest insertion first, retain the frozen town_ini.cgi limit.
// Caller owns the transaction: news must commit with the source event.
export const TOWN_NEWS_LIMIT=100;
export function initTownNewsTables(db){
 db.exec("CREATE TABLE IF NOT EXISTS town_news(id INTEGER PRIMARY KEY AUTOINCREMENT,created_at INTEGER NOT NULL,category TEXT NOT NULL,original_message TEXT NOT NULL,details_json TEXT NOT NULL);");
}
export function recordTownNewsInTransaction(db,{now,category,message,details}){
 if(!Number.isSafeInteger(now)||now<0||typeof category!=="string"||!category||typeof message!=="string"||!message)throw Error("無效城鎮新聞");
 db.prepare("INSERT INTO town_news(created_at,category,original_message,details_json) VALUES(?,?,?,?)").run(now,category,message,JSON.stringify(details??{}));
 db.prepare("DELETE FROM town_news WHERE id NOT IN (SELECT id FROM town_news ORDER BY id DESC LIMIT ?)").run(TOWN_NEWS_LIMIT);
}
export function readTownNews(db){
 return db.prepare("SELECT id,created_at,category,original_message,details_json FROM town_news ORDER BY id DESC LIMIT ?").all(TOWN_NEWS_LIMIT).map(row=>({id:row.id,createdAt:row.created_at,category:row.category,originalMessage:row.original_message,details:JSON.parse(row.details_json)}));
}
