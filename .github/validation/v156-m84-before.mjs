import assert from "node:assert/strict";
import {readFileSync,writeFileSync} from "node:fs";
const [oldPath,curPath,modPath,testPath,out]=process.argv.slice(2);
const [old,cur,mod,test]=[oldPath,curPath,modPath,testPath].map(p=>readFileSync(p,"utf8"));
function once(s,a,b){assert.equal(s.split(a).length,2,"unique anchor");return s.replace(a,b);}
const fn=mod.split("export function createStaticFileSender(STATIC_ROOT) {\n")[1].split("\n  return safeFile;")[0];
assert.equal(once(once(once(cur,'import {createStaticFileSender} from "./http-static.mjs";\n',""),'import { resolve, dirname } from "node:path";','import { resolve, dirname, extname, sep } from "node:path";'),"const safeFile=createStaticFileSender(STATIC_ROOT);",fn),old);
const imp='import {createStaticFileSender} from "../src/http-static.mjs";';
const local='import {existsSync} from "node:fs";\nimport {resolve,extname,sep} from "node:path";\nfunction createStaticFileSender(STATIC_ROOT) {\n'+fn+'\n  return safeFile;\n}';
const derived=once(test,imp,local);assert.equal(once(derived,local,imp),test);
writeFileSync(out,derived,{flag:"wx"});
console.log("V156_M84_DERIVED "+JSON.stringify({reverseExact:true,serverReverseExact:true,originalBytes:Buffer.byteLength(test),derivedBytes:Buffer.byteLength(derived),functionLines:fn.split("\n").length}));
