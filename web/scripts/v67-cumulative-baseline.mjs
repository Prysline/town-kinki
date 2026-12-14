import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {resolve} from "node:path";
const root=resolve(process.argv[2]), tap=readFileSync(process.argv[3],"utf8");
const m=JSON.parse(readFileSync(new URL("../docs/validation/V67-TAP-MANIFEST.json",import.meta.url),"utf8"));
const git=(...args)=>execFileSync("git",args,{cwd:root,encoding:"utf8",maxBuffer:32*1024*1024}).trim();
const original="f74e077780ed96f9b271f66e5afe63037c7c7403";
assert.equal(git("rev-parse","HEAD"),m.consolidated.sha);
assert.equal(git("rev-parse","HEAD^{tree}"),m.consolidated.tree);
assert.equal(git("rev-parse",original+"^{tree}"),"6d2c623bdddaa347c2db0ad53063eb737717f0a5");
assert.equal(git("rev-parse",m.historical.sha+"^{tree}"),m.historical.tree);
assert.equal(git("rev-parse",m.cumulative.sha+"^{tree}"),m.cumulative.tree);
function blobs(ref){
 return new Map(git("ls-tree","-r",ref).split("\n").filter(x=>x.includes("\tblob ")===false).map(l=>{
  const a=l.match(/^\d+ blob ([a-f0-9]{40})\t(.+)$/);
  return a?[a[2],a[1]]:null;
 }).filter(Boolean));
}
const o=blobs(original), h=blobs(m.historical.sha), b=blobs(m.cumulative.sha), c=blobs("HEAD");
const sources=[...o.keys()].filter(x=>/\.(cgi|pl|pm)$/.test(x));
assert.ok(sources.length>0);
for(const p of sources)assert.equal(c.get(p),o.get(p),"original source "+p);
const tests=m=>[...m.keys()].filter(p=>/^web\/tests\/[^/]+\.test\.mjs$/.test(p)).sort();
assert.equal(tests(h).length,117);
assert.deepEqual(tests(h),tests(b));
assert.deepEqual(tests(b),tests(c));
assert.equal(c.get("web/package.json"),b.get("web/package.json"));
for(const [p,sha] of b)assert.equal(c.get(p),sha,"consolidation changed existing file "+p);
const archived=[...c.keys()].filter(p=>!b.has(p));
assert.equal(archived.length,431);
for(const p of archived)assert.match(p,/^web\/(docs\/validation|scripts\/v)/);
const names=tap.split(/\r?\n/).filter(l=>/^(?:not )?ok \d+ - /.test(l)).map(l=>l.replace(/^(?:not )?ok \d+ - /,"").trim());
assert.deepEqual(names,m.cumulative.names,"exact ordered discovered test names");
const counts=new Map();for(const n of names)counts.set(n,(counts.get(n)||0)+1);
for(const n of m.historical.names){assert.ok(counts.get(n)>0,"missing historical test "+n);counts.set(n,counts.get(n)-1);}
const extra=[];for(const [n,k] of counts)for(let i=0;i<k;i++)extra.push(n);
assert.deepEqual(extra.sort(),[...m.added].sort());
for(const [k,v] of Object.entries({tests:1009,pass:1009,fail:0,cancelled:0,skipped:0,todo:0})){
 assert.match(tap,new RegExp("^# "+k+" "+v+"$","m"));
}
assert.doesNotMatch(tap,/^not ok \d+/m);
console.log("V67_BASELINE "+JSON.stringify({sha:m.consolidated.sha,tree:m.consolidated.tree,sourceBlobs:sources.length,testFiles:117,old:992,retained:992,added:17,passed:1009,archiveOnly:431,human:false}));
