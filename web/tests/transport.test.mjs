import test from "node:test";
import assert from "node:assert/strict";
import { quoteTrainFare,trainDestinations,travelByTrain } from "../src/transport.mjs";
import {createStationRoutes} from "../src/routes/station.mjs";
import { createCharacterData } from "../src/engine.mjs";

const ORIGINAL_ROUTES=[
  [0,1,950],
  [0,2,780],
  [0,3,1210],
  [1,2,950],
  [1,3,2210],
  [2,3,1530]
];
test("station.cgi::idou 六組四城票價，往返同價且涵蓋全部 12 種異城方向",()=>{
  for(const [from,to,amount] of ORIGINAL_ROUTES){
    assert.equal(quoteTrainFare(from,to),amount);
    assert.equal(quoteTrainFare(to,from),amount);
  }
  for(let from=0;from<4;from++){
    const destinations=trainDestinations(from);
    assert.deepEqual(destinations.map(route=>route.townId),[0,1,2,3]);
    assert.equal(destinations[from].fare,0);
    for(let to=0;to<4;to++){
      if(from!==to)assert.equal(destinations[to].fare,quoteTrainFare(from,to));
    }
  }
});
test("同城、錯誤目的地、非整數目的地皆拒絕，不能免票切換",()=>{
  for(let town=0;town<4;town++)
    assert.throws(()=>quoteTrainFare(town,town),/已在此城鎮/);
  for(const dest of [-1,4,99,1.1,"1",null,undefined])
    assert.throws(()=>quoteTrainFare(0,dest),/不存在的城鎮/);
  for(const from of [-1,4,0.1,"0",null])
    assert.throws(()=>quoteTrainFare(from,1),/不存在的城鎮/);
});
test("移動會按伺服器存檔城鎮收現金；餘額不足不得改地點，來源物件不變",()=>{
  const initial=createCharacterData("旅客","other",100000);
  const enough={...initial,townId:1,money:2210};
  const travelled=travelByTrain(enough,3);
  assert.equal(travelled.fare,2210);
  assert.equal(travelled.fromTownId,1);
  assert.equal(travelled.toTownId,3);
  assert.equal(travelled.character.money,0);
  assert.equal(travelled.character.townId,3);
  assert.equal(enough.money,2210);
  assert.equal(enough.townId,1);
  assert.throws(()=>travelByTrain({...enough,money:2209},3),/現金不足/);
  assert.throws(()=>travelByTrain({...enough,money:-1},3),/現金數值不正確/);
  assert.throws(()=>travelByTrain({...enough,money:1.2},3),/現金數值不正確/);
});

test("電車 HTTP adapter 保留公路閘門、登入者扣款及 snapshot 次序",()=>{
  class HttpError extends Error{constructor(status,message){super(message);this.status=status;}}
  let character={...createCharacterData("旅客","other",100000),townId:1,money:2210};
  const calls=[],db={},roadSource={},res={},user={id:7};
  let pending=true;
  const {handleStationMove}=createStationRoutes({db,roadSource,roadOverview:(d,id,source,now)=>{
    assert.equal(d,db);assert.equal(id,7);assert.equal(source,roadSource);assert.equal(now,123);calls.push("guard");return {pending};
  },gameNow:()=>{calls.push("clock");return 123;},mutateCharacter:(id,fn)=>{
    assert.equal(id,7);calls.push("mutation");const result=fn(character);character=result.character;return result;
  },snapshot:u=>{assert.equal(u,user);calls.push("snapshot");return {character};},sendJson:(r,status,body)=>{assert.equal(r,res);calls.push("response");return {status,body};},HttpError});
  assert.throws(()=>handleStationMove(res,user,{townId:3}),e=>e.status===400&&/公路旅程尚未抵達/.test(e.message));
  assert.deepEqual(calls,["clock","guard"]);assert.equal(character.money,2210);
  pending=false;calls.length=0;
  const result=handleStationMove(res,user,{townId:3,userId:999,fromTownId:0});
  assert.equal(result.status,200);assert.deepEqual(result.body.travelResult,{fromTownId:1,toTownId:3,fare:2210});
  assert.equal(result.body.character.money,0);assert.equal(result.body.character.townId,3);
  assert.deepEqual(calls,["clock","guard","mutation","snapshot","response"]);
  calls.length=0;
  assert.throws(()=>handleStationMove(res,user,{townId:0}),e=>e.status===400&&/現金不足/.test(e.message));
  assert.deepEqual(calls,["clock","guard","mutation"]);assert.equal(character.townId,3);assert.equal(character.money,0);
});
