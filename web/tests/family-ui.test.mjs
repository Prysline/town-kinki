import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createFamilyUI} from "../public/modules/family.js";
const src=name=>readFileSync(new URL("../public/"+name,import.meta.url),"utf8");
test("SC-02 family UI connects actual routes, typed mailbox, server account and retry; static contract not browser",()=>{
 const app=src("app.js"),html=src("index.html"),mod=src("modules/family.js");
 assert.equal(typeof createFamilyUI,"function");
 for(const id of ["family-panel","home-family","family-content","family-refresh","family-retry","family-status"])assert.ok(html.includes('id="'+id+'"'));
 assert.match(app,/familyUI\.mailActions\(item,mail\)/);
 assert.match(src("modules/mailbox-view.js"),/mailActions\(item,mail\)/);
 assert.match(app,/familyUI\.sync\(\)/);
 assert.match(app,/if\(panelId==="family-panel"\)familyUI\.open\(\)/);
 for(const action of ["register","delete-profile","invite","accept","date","break","name","educate","feed","contact","rank-couples","rank-children"])assert.ok(mod.includes('"'+action+'"'));
 assert.match(mod,/api\("family\/action",body\)/);
 assert.match(mod,/api\("family\/overview\?"/);
 assert.match(mod,/enterpriseReceiptScope/);
 assert.match(mod,/busy=true;remember\(body\)/);
 assert.match(mod,/const v=version,body=retry\?pending/);
 assert.match(mod,/textContent/);
 assert.doesNotMatch(mod,/\.innerHTML\s*=/);
});

import {profileLabels,profileValues,dateTitles,dateMessages,displayProfileValue,displayDateTitle,displayDateMessage} from "../public/modules/family-display.js";
import {parseProfileOptions} from "../src/social-family-store.mjs";
import {parseFamilyRules} from "../src/social-family-source.mjs";
test("SC-02 display translation covers every frozen profile option and date without rewriting wire values",()=>{
 const original=n=>readFileSync(new URL("../../"+n,import.meta.url),"utf8");
 const ini=original("town_ini.cgi"),kekkon=original("kekkon.cgi");
 const options=parseProfileOptions(ini,kekkon),rules=parseFamilyRules(ini,kekkon,original("dat_dir/love.cgi"));
 assert.deepEqual(Object.keys(profileLabels),Object.keys(options));
 for(const [key,values] of Object.entries(options)){
  assert.deepEqual(Object.keys(profileValues[key]),values);
  for(const v of values){assert.equal(displayProfileValue(key,v),profileValues[key][v]);assert.doesNotMatch(profileValues[key][v],/[\u3040-\u30ff]/);}
 }
 assert.deepEqual(Object.keys(dateTitles),rules.dates.map(d=>d.name));
 assert.deepEqual(Object.keys(dateMessages),rules.dates.map(d=>d.message));
 for(const d of rules.dates){assert.ok(displayDateTitle(d.name));assert.ok(displayDateMessage(d.message));assert.doesNotMatch(displayDateTitle(d.name)+displayDateMessage(d.message),/[\u3040-\u30ff]/);}
 assert.match(src("modules/family.js"),/\[d\.name,displayDateTitle\(d\.name\)/);
 assert.match(src("modules/family.js"),/\[v,displayProfileValue\(k,v\)/);
});
