import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {displayTownNews,newsMinute} from "../public/modules/town-news.js";
test("town news UI uses source categories, local game minute and literal names",()=>{
 const row={category:"就職",details:{names:["<b>A</b>","B"],child:"C",job:"原職"}};
 assert.equal(displayTownNews(row,j=>j==="原職"?"譯職":j),"<b>A</b> 與 B 的孩子「C」已自立，成為譯職。");
 assert.equal(newsMinute(Date.UTC(2026,10,30,16,1),"Asia/Taipei"),"2026/12/01 00:01");
 const src=readFileSync(new URL("../public/modules/town-news.js",import.meta.url),"utf8");
 assert.match(src,/line\.textContent/);assert.doesNotMatch(src,/\.innerHTML\s*=/);
});
