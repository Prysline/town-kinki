import assert from "node:assert/strict";
import {readFileSync,writeFileSync} from "node:fs";
const path=process.argv[2],original=readFileSync(path,"utf8");
let next=original;
const pairs=[
 ["!document.querySelector('#auth').hidden","document.querySelector('#auth')?.hidden===false"],
 ["!document.querySelector('#game').hidden","document.querySelector('#game')?.hidden===false"]
];
for(const [a,b] of pairs){assert.equal(next.split(a).length,2);assert.ok(!next.includes(b));next=next.replace(a,b);}
let reversed=next;for(const [a,b] of pairs)reversed=reversed.replace(b,a);
assert.equal(reversed,original);
console.log("V103_READINESS_ONLY "+JSON.stringify({replacements:pairs.length,reverseByteEqual:true,gameplayAssertionsChanged:false,timeoutUnchanged:true,human:false}));
writeFileSync(path,next);
