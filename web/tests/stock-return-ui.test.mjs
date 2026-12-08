import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {shouldReturnToTown,canReturnToTown,returnReceiptKey} from "../public/modules/town-return.js";
const live={character:{name:"居民"},stock:{},roadTravel:{pending:null}};
test("BK-05 SPA return semantics: original completed town actions, not GET/poll/stock or facility loops",()=>{
  for(const path of ["login","character","job","work","meal/eat","train","hospital/treat","bank","bank/term","bank/transfer","bank/loan/borrow","bank/loan/payoff","house/build","house/remodel","house/sell","move","road/arrive","onsen/leave"])
    assert.equal(shouldReturnToTown(path,{},live),true,path);
  for(const path of ["state","town/return","stock/access","inventory/legacy/use","retail/buy","crafting/make","coupon/redeem","recycle/buy","recycle/sell","wholesale/buy","arcade/dice/play","fishing/cast","map/tile","solo/time/advance","road/start","onsen/enter","register"])
    assert.equal(shouldReturnToTown(path,{},live),false,path);
  assert.equal(canReturnToTown({...live,onsen:{active:{id:1}}}),false);
  assert.equal(canReturnToTown({...live,roadTravel:{pending:{id:1}}}),false);
  assert.equal(canReturnToTown({character:null}),false);
  assert.equal(canReturnToTown({...live,horseRace:{active:{id:1}}}),false);
  assert.equal(shouldReturnToTown("bank",{}, {...live,horseRace:{active:{id:1}}}),false);
  assert.equal(canReturnToTown({...live,horseRace:{active:null}}),true);
  assert.equal(returnReceiptKey("road/arrive",{tripId:5}),"stock_road_5");
  assert.equal(returnReceiptKey("onsen/leave",{visitId:7}),"stock_onsen_7");
  assert.equal(returnReceiptKey("bank/transfer",{requestId:"abcdefgh"}),"stock_return_bank_transfer_abcdefgh");
  assert.equal(returnReceiptKey("manual",{},()=>"abcdefghijkl"),"stock_return_abcdefghijkl");
  const script=readFileSync(new URL("../public/app.js",import.meta.url),"utf8");
  const client=readFileSync(new URL("../public/modules/api-client.js",import.meta.url),"utf8");
  assert.match(client,/if\(data!==undefined&&shouldReturnToTown\(path,data,result\)\)/);
  assert.match(script,/import \{createApiClient\} from "\.\/modules\/api-client\.js";/);
  assert.ok(script.includes('const api=createApiClient({fetch:(...args)=>fetch(...args),shouldReturnToTown,returnTownFor,returnReceiptKey});'));
  const poll=script.slice(script.lastIndexOf("setInterval(async () => {"));
  assert.match(poll,/const next=await api\("state"\);/);
  assert.match(poll,/state=next;render\(\);/);
  assert.match(poll,/horseRaceUI\.isBusy\(\)\|\|state\.horseRace\?\.active/);
  assert.doesNotMatch(poll,/returnTownFor|town\/return|stock\/access/);
});
