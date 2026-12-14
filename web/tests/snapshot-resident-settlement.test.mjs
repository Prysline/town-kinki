import test from "node:test";
import assert from "node:assert/strict";
import {settleSnapshotResident} from "../src/snapshot-resident-settlement.mjs";

const today="2026-12-06",now=1796500000000,user={id:7},db={};
const base={bodyEnergy:10,brainEnergy:20,recoveredAt:10,lastHealthDay:today,healthIndex:50,lastEventDay:today,stats:{power:20},bank:100};
function fixture(character=base){
  const trace=[];
  let current=character&&{...character};
  let recovered=null,health=null;
  const deps={db,MODE:"multi",
    settleBankInterest(d,id,day,n){assert.deepEqual([d,id,day,n],[db,7,today,now]);trace.push("bank");if(current)current={...current,bank:101};},
    getCharacter(id){assert.equal(id,7);trace.push("load");return current;},
    recoverEnergy(c,n){assert.equal(n,now);trace.push("recover");assert.equal(c,current);return recovered?{...c,...recovered}:c;},
    maxBodyEnergy(stats){assert.equal(stats,base.stats);trace.push("bodyMax");return 99;},
    maxBrainEnergy(stats){assert.equal(stats,base.stats);trace.push("brainMax");return 88;},
    settleDailyHealth(c,day,b,m,n){assert.deepEqual([day,b,m,n],[today,99,88,now]);trace.push("health");return {character:health?{...c,...health}:c};},
    saveCharacter(id,c){assert.equal(id,7);trace.push("save");current=c;},
    settleDailyIllnessEvent(d,id,day,n,rng,mode){assert.deepEqual([d,id,day,n,rng,mode],[db,7,today,now,Math.random,"multi"]);trace.push("event");current={...current,lastEventDay:today,healthIndex:75};}
  };
  return {trace,deps,recovery(v){recovered=v;},health(v){health=v;},current:()=>current};
}

test("M53 主狀態居民結算：匿名及缺角色的原呼叫邊界",()=>{
  const f=fixture(null);
  assert.equal(settleSnapshotResident(f.deps,null,today,now),null);
  assert.deepEqual(f.trace,[]);
  assert.equal(settleSnapshotResident(f.deps,user,today,now),null);
  assert.deepEqual(f.trace,["bank","load"]);
});

test("M53 主狀態居民結算：先計息讀回、能量健康保存、事件原 RNG 及再次讀回",()=>{
  const f=fixture({...base,lastEventDay:"2026-12-05",lastHealthDay:"2026-12-05"});
  f.recovery({bodyEnergy:11,recoveredAt:now});
  f.health({lastHealthDay:today,healthIndex:51});
  const result=settleSnapshotResident(f.deps,user,today,now);
  assert.deepEqual(f.trace,["bank","load","recover","bodyMax","brainMax","health","save","event","load"]);
  assert.equal(result,f.current());
  assert.deepEqual(result,{...base,bank:101,bodyEnergy:11,recoveredAt:now,healthIndex:75});
});

test("M53 主狀態居民結算：原五欄保存條件、同日不重抽及例外原序",()=>{
  const f=fixture();
  assert.deepEqual(settleSnapshotResident(f.deps,user,today,now),{...base,bank:101});
  assert.deepEqual(f.trace,["bank","load","recover","bodyMax","brainMax","health"]);
  for(const [key,value] of [["bodyEnergy",12],["brainEnergy",21],["recoveredAt",11],["lastHealthDay","2026-12-05"],["healthIndex",49]]){
    const changed=fixture();changed.health({[key]:value});
    assert.equal(settleSnapshotResident(changed.deps,user,today,now)[key],value);
    assert.deepEqual(changed.trace,["bank","load","recover","bodyMax","brainMax","health","save"]);
  }
  const stale=fixture({...base,lastEventDay:""});
  assert.equal(settleSnapshotResident(stale.deps,user,today,now).lastEventDay,today);
  assert.deepEqual(stale.trace,["bank","load","recover","bodyMax","brainMax","health","event","load"]);
  const err=new Error("original error"),failed=fixture({...base,lastEventDay:""});
  failed.recovery({bodyEnergy:11});
  failed.deps.saveCharacter=()=>{failed.trace.push("save");throw err;};
  assert.throws(()=>settleSnapshotResident(failed.deps,user,today,now),e=>e===err);
  assert.deepEqual(failed.trace,["bank","load","recover","bodyMax","brainMax","health","save"]);
  const bankFailed=fixture();bankFailed.deps.settleBankInterest=()=>{throw err;};
  assert.throws(()=>settleSnapshotResident(bankFailed.deps,user,today,now),e=>e===err);
  assert.deepEqual(bankFailed.trace,[]);
});
