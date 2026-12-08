import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {readFileSync,writeFileSync} from "node:fs";
const [from,to]=process.argv.slice(2);
assert.equal(execFileSync("git",["hash-object",from],{encoding:"utf8"}).trim(),"fb8a3f7fc87097926a69b0afd57383358c9ae6bc");
const src=readFileSync(from,"utf8"),old="assert.equal(git(a,\"rev-parse\",\"HEAD\"),\"c18f56e8df68f3c8998c1ba7733500026e34424b\");assert.equal(git(a,\"rev-parse\",\"HEAD^{tree}\"),\"d462bbd51f94066499ff3c1e084d6fa4532ed47e\");\nassert.equal(git(b,\"rev-parse\",\"4711a677a09c4b88ec9ce1e780490a42a2ecc99a^{tree}\"),\"8e961de19ef0a799dccb43f5b78a1a7266db235c\");\nassert.deepEqual(git(b,\"diff\",\"--name-only\",\"4711a677a09c4b88ec9ce1e780490a42a2ecc99a\",\"HEAD\").split(\"\\n\").filter(Boolean).sort(),[\".github/workflows/v19-retail-fixed-diff.yml\",\"web/docs/validation/V19-RETAIL-FIXED-DIFF.md\",\"web/scripts/v13-retail-ui-diff.mjs\"]);",next="assert.equal(git(a,\"rev-parse\",\"HEAD\"),\"224d5323f3e5c57ac3d1af305c05177268e5b40f\");assert.equal(git(a,\"rev-parse\",\"HEAD^{tree}\"),\"dd67ad4a218046e0ac438029e89a4447a6434f67\");\nassert.equal(git(b,\"rev-parse\",\"HEAD\"),\"85ef8091353bf60c4ab2f46bac951c11a1df8483\");assert.equal(git(b,\"rev-parse\",\"HEAD^{tree}\"),\"2c394b60ed980f2c3f743e64108103853dc16d28\");\nassert.equal(git(a,\"status\",\"--porcelain\"),\"\");assert.equal(git(b,\"status\",\"--porcelain\"),\"\");";
assert.equal(src.split(old).length,2);
const out=src.replace(old,next);assert.equal(out.replace(next,old),src);
writeFileSync(to,out,{flag:"wx"});
