import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import * as housing from "../src/housing.mjs";
import * as quotes from "../src/housing-catalog.mjs";
const cfg=readFileSync(new URL("../../town_ini.cgi",import.meta.url),"utf8");
const commands=readFileSync(new URL("../../command.pl",import.meta.url),"utf8");
const catalog=housing.parseHouseCatalog(cfg,commands);

test("M70 住宅報價：原公開介面與共用目錄同一權威、完整原設計及安全價格",()=>{
  for(const key of ["INTERIOR_LABELS","MAX_NORMAL_HOUSES","parseHouseCatalog","getHouseQuote","publicHouseCatalog","getHouseSaleQuote","getHouseRemodelQuote"])
    assert.equal(housing[key],quotes[key],key);
  assert.deepEqual(catalog.landWan,[5000,2000,1000,500]);
  assert.deepEqual(catalog.interiorWan,[1200,800,400,100]);
  assert.equal(catalog.legacyMaximumHouses,5);
  assert.equal(housing.MAX_NORMAL_HOUSES,1);
  const source=cfg.match(/%ie_hash\s*=\s*\(([^;]+)\);/)[1];
  const original=[...source.matchAll(/'([^']+)'\s*,\s*(?:'(\d+)'|(\d+))/g)].filter(m=>/^house\/[A-Za-z0-9_-]+\.gif$/.test(m[1]));
  assert.equal(catalog.houses.length,original.length);
  for(const m of original){
    const amount=Number(m[2]??m[3]),supported=Number.isSafeInteger(amount)&&Number.isSafeInteger(amount*10000);
    assert.deepEqual(catalog.houses.find(x=>x.id===m[1]),{id:m[1],image:m[1],priceWan:supported?amount:null,supported});
  }
  const unsupported=catalog.houses.filter(x=>!x.supported);
  assert.ok(unsupported.length>0);
  for(const item of unsupported)assert.throws(()=>housing.getHouseQuote(catalog,3,item.id,3),/尚未支援/);
});

test("M70 住宅報價：四城四級全可支援外觀、出售僅地價及既有一屋邊界",()=>{
  for(let town=0;town<4;town++){
    const pub=housing.publicHouseCatalog(catalog,town,0);
    assert.equal(pub.canBuild,true);
    assert.equal(housing.publicHouseCatalog(catalog,town,1).canBuild,false);
    assert.equal(pub.originalMaximumBuildings,5);
    assert.deepEqual(pub.designs,catalog.houses);
    assert.deepEqual(pub.interiorOptions.map(x=>x.priceWan),catalog.interiorWan);
    assert.deepEqual(housing.getHouseSaleQuote(catalog,town),{townId:town,landWan:catalog.landWan[town],refund:catalog.landWan[town]*10000});
    for(const design of catalog.houses.filter(x=>x.supported))for(let rank=0;rank<4;rank++){
      const totalWan=catalog.landWan[town]+design.priceWan+catalog.interiorWan[rank];
      assert.deepEqual(housing.getHouseQuote(catalog,town,design.id,rank),{townId:town,image:design.image,interiorRank:rank,landWan:catalog.landWan[town],appearanceWan:design.priceWan,interiorWan:catalog.interiorWan[rank],totalWan,total:totalWan*10000});
    }
  }
  assert.throws(()=>housing.getHouseSaleQuote(catalog,4),/不存在的城鎮/);
  assert.throws(()=>housing.getHouseQuote(catalog,3,"house/kamakura.gif",3,1),/第一筆/);
  const unsafe={...catalog,landWan:[Number.MAX_SAFE_INTEGER,2000,1000,500]};
  assert.throws(()=>housing.getHouseQuote(unsafe,0,"house/kamakura.gif",3),/超出/);
  assert.throws(()=>housing.getHouseSaleQuote(unsafe,0),/退款金額無效/);
});

test("M70 住宅報價：原改裝 null 選項、SQLite 與公開住宅欄位及完整選定費用",()=>{
  const row={id:1,image:"house/kamakura.gif",interior_rank:3};
  const pub={id:1,image:row.image,interiorRank:3};
  for(const house of [row,pub]){
    const image=housing.getHouseRemodelQuote(catalog,house,{image:"house/house_1.gif",interiorRank:null});
    assert.deepEqual(image,{image:"house/house_1.gif",interiorRank:3,oldImage:row.image,oldInteriorRank:3,imageWan:160,interiorWan:0,totalWan:160,total:1600000});
    const rank=housing.getHouseRemodelQuote(catalog,house,{image:null,interiorRank:0});
    assert.deepEqual(rank,{image:row.image,interiorRank:0,oldImage:row.image,oldInteriorRank:3,imageWan:0,interiorWan:1200,totalWan:1200,total:12000000});
    const both=housing.getHouseRemodelQuote(catalog,house,{image:"house/house_1.gif",interiorRank:2});
    assert.equal(both.total,5600000);
    assert.throws(()=>housing.getHouseRemodelQuote(catalog,house,{image:null,interiorRank:null}),/至少/);
    assert.throws(()=>housing.getHouseRemodelQuote(catalog,house,{image:null,interiorRank:4}),/室內/);
    assert.throws(()=>housing.getHouseRemodelQuote(catalog,house,{image:undefined,interiorRank:null}),/尚未支援/);
  }
  assert.equal(housing.getHouseRemodelQuote(catalog,{...pub,interiorRank:0},{image:null,interiorRank:3}).total,1000000);
});
