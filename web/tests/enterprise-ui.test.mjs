import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {remodelCost,enterpriseLabels} from "../public/modules/enterprise.js";
const src=name=>readFileSync(new URL("../public/"+name,import.meta.url),"utf8");
test("HS-03 Web UI quotes use the approved additional appearance multiplier and safe integer",()=>{
 assert.equal(remodelCost({supported:true,priceWan:50},2),1000000);
 assert.equal(remodelCost({supported:true,priceWan:50},2.5),1250000);
 assert.equal(remodelCost({supported:false,priceWan:50},2),null);
 assert.equal(remodelCost({supported:true,priceWan:900719925474},2),null);
 assert.equal(enterpriseLabels.corporation,"股份有限公司");
});
test("HS-03/04 enterprise UI DOM and real API wiring; not a browser test",()=>{
 const app=src("app.js"),html=src("index.html"),mod=src("modules/enterprise.js");
 for(const id of ["enterprise-build-panel","enterprise-visit-panel","enterprise-visit-title","enterprise-visit-close","enterprise-visit-body"])assert.ok(html.includes('id="'+id+'"'));
 assert.match(app,/enterpriseUI\.makeRemodelForm\(house,catalog\)/);
 assert.match(app,/return enterpriseUI\.open\(houseId,kind\)/);
 for(const route of ["enterprise/quote","enterprise/build","enterprise/remodel","enterprise/overview","enterprise/action"])assert.ok(mod.includes(route));
 assert.match(mod,/requestId:id/);
 assert.match(mod,/pending\.get\(key\)/);
});

test("HS-03/04 resale and manufacture UI use the dedicated runtime endpoints",()=>{
 const app=src("app.js"),mod=src("modules/enterprise.js");
 assert.match(app,/\["operation","corporation","resale"\]\.includes\(kind\)/);
 for(const token of ["enterprise/resale","enterprise/manufacture","action:\"preview\"","action:\"produce\"","makePending"])assert.ok(mod.includes(token));
});

test("enterprise retry is stable per server account scope and persists before dispatch",()=>{
 const mod=src("modules/enterprise.js");
 assert.match(mod,/enterpriseReceiptScope/);
 assert.match(mod,/sessionStorage\.setItem\(storageKey\(actor\)/);
 assert.match(mod,/pending\.set\(key,id\);savePending\(actor\)/);
 assert.match(mod,/enterprise-retry-pending/);
 assert.match(mod,/pending\.size&&!pending\.has\(key\)/);
});
