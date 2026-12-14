import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {readFileSync,writeFileSync} from "node:fs";
const [from,to]=process.argv.slice(2);
assert.equal(execFileSync("git",["hash-object",from],{encoding:"utf8"}).trim(),"fb8a3f7fc87097926a69b0afd57383358c9ae6bc");
const src=readFileSync(from,"utf8"),old="assert.equal(git(a,\"rev-parse\",\"HEAD\"),\"c18f56e8df68f3c8998c1ba7733500026e34424b\");assert.equal(git(a,\"rev-parse\",\"HEAD^{tree}\"),\"d462bbd51f94066499ff3c1e084d6fa4532ed47e\");\nassert.equal(git(b,\"rev-parse\",\"4711a677a09c4b88ec9ce1e780490a42a2ecc99a^{tree}\"),\"8e961de19ef0a799dccb43f5b78a1a7266db235c\");\nassert.deepEqual(git(b,\"diff\",\"--name-only\",\"4711a677a09c4b88ec9ce1e780490a42a2ecc99a\",\"HEAD\").split(\"\\n\").filter(Boolean).sort(),[\".github/workflows/v19-retail-fixed-diff.yml\",\"web/docs/validation/V19-RETAIL-FIXED-DIFF.md\",\"web/scripts/v13-retail-ui-diff.mjs\"]);";
assert.equal(src.split(old).length,2);
writeFileSync(to,src.replace(old,"assert.equal(git(a,\"rev-parse\",\"HEAD\"),\"d735158ed7f9a378b8d406c5f084428dbd753323\");assert.equal(git(a,\"rev-parse\",\"HEAD^{tree}\"),\"fd3f4258cfc8fe0cd4284a2c2c0c29f5d70bf9e4\");\nassert.equal(git(b,\"rev-parse\",\"HEAD\"),\"c0e6539d3585ae61f30f41712142d8aa6fb8ba43\");assert.equal(git(b,\"rev-parse\",\"HEAD^{tree}\"),\"63daea34dcf68046c762994b6e95ac26fe680979\");\nassert.equal(git(a,\"status\",\"--porcelain\"),\"\");assert.equal(git(b,\"status\",\"--porcelain\"),\"\");"),{flag:"wx"});
