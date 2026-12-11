import assert from "node:assert/strict";
import {readFileSync,writeFileSync} from "node:fs";
const [serverBefore,serverAfter,moduleAfter,testAfter,output]=process.argv.slice(2);
const [old,cur,mod,original]=[serverBefore,serverAfter,moduleAfter,testAfter].map(p=>readFileSync(p,"utf8"));
function once(s,from,to){assert.equal(s.split(from).length,2,"unique transform anchor");return s.replace(from,to);}
const imp='import {projectSnapshotEquipment} from "./snapshot-equipment-projection.mjs";\n';
const call="    ...projectSnapshotEquipment({db,listEquipmentItems,listEquipmentTransactions},user,updated,equipmentAvailable,equipmentCatalog),";
const fields=mod.split("  return {\n")[1].split("  };")[0].trimEnd();
assert.equal(once(once(cur,imp,""),call,fields),old,"original server reconstructed exactly");
assert.ok(old.includes(fields));
const testImport='import {projectSnapshotEquipment} from "../src/snapshot-equipment-projection.mjs";';
const local='function projectSnapshotEquipment({db,listEquipmentItems,listEquipmentTransactions},user,updated,equipmentAvailable,equipmentCatalog){\n  return {\n'+fields+'\n  };\n}';
const derived=once(original,testImport,local);
assert.equal(once(derived,local,testImport),original);
writeFileSync(output,derived,{flag:"wx"});
console.log("V155_M67_DERIVED "+JSON.stringify({reverseExact:true,serverReverseExact:true,originalBytes:Buffer.byteLength(original),derivedBytes:Buffer.byteLength(derived),sourceFields:fields}));
