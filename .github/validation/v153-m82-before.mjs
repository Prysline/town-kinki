import assert from "node:assert/strict";
import {readFileSync,writeFileSync} from "node:fs";
const [source,output]=process.argv.slice(2);
const original=readFileSync(source,"utf8");
const lines=[
'import * as housingReadModel from "../src/housing-read-model.mjs";\n',
'  assert.equal(listHouses,housingReadModel.listHouses);\n',
'  assert.equal(listHouseEvents,housingReadModel.listHouseEvents);\n',
'  assert.equal(listHouseRemodelEvents,housingReadModel.listHouseRemodelEvents);\n'
];
let derived=original;
const undo=[];
for(const line of lines){
  const index=derived.indexOf(line);
  assert(index>=0);
  assert.equal(derived.indexOf(line,index+line.length),-1);
  derived=derived.slice(0,index)+derived.slice(index+line.length);
  undo.unshift({index,line});
}
let reverse=derived;
for(const {index,line} of undo)reverse=reverse.slice(0,index)+line+reverse.slice(index);
assert.equal(reverse,original);
writeFileSync(output,derived,{flag:"wx"});
console.log("V153_DERIVE",JSON.stringify({reverseExact:true,originalBytes:Buffer.byteLength(original),derivedBytes:Buffer.byteLength(derived),removedModuleIdentityAssertions:3}));
