import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
const path = process.argv[2];
const original = readFileSync(path, "utf8");
const changes = [
  ['requestId:"v56_lost_only"},[[5,0],[10,9]]', 'requestId:"v56_lost_only"},[[5,0],[10,9],[4,3]]'],
  ['requestId:"v56_bus_roller"},[]', 'requestId:"v56_bus_roller"},[[10,0]]'],
];
let adapted = original;
for (const [before, after] of changes) {
  assert.equal(adapted.split(before).length, 2);
  assert.equal(adapted.includes(after), false);
  adapted = adapted.replace(before, after);
}
let reversed = adapted;
for (const [before, after] of [...changes].reverse()) {
  assert.equal(reversed.split(after).length, 2);
  reversed = reversed.replace(after, before);
}
assert.deepEqual(Buffer.from(reversed), Buffer.from(original));
writeFileSync(path, adapted);
console.log("V100_FIXTURE_ONLY " + JSON.stringify({lostOnly:[4,3], busHeldRoller:[10,0], reverseByteEqual:true, gameplayAssertionsChanged:false}));
