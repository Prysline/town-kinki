import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {hungerStatus,physiqueStatus,MEAL_COOLDOWN_MS} from "../src/dining.mjs";
import {initDiningStockTables,ensureDiningRotation,listedDiningMeals,takeDiningStock} from "../src/dining-stock.mjs";
import {projectSnapshotDining} from "../src/snapshot-dining-projection.mjs";

const deps={hungerStatus,physiqueStatus,MEAL_COOLDOWN_MS};
const now=1700000000000,today="2023-11-14";
const player={lastMealAt:0,height:170,weight:61,money:300};
const meal={key:"meal-main-1",name:"餐點",menu:"main",price:300,calories:500,gains:{kenkou:1},stock:1};
const project=(p,meals=[meal],t=now)=>projectSnapshotDining(deps,p,t,today,meals);

test("M65 食堂主狀態：原飽足、BMI、冷卻邊界及拒絕優先序",()=>{
  const menu=[{...meal,stock:0},{...meal,key:"meal-main-2",price:301},meal];
  const p={...player,lastMealAt:now-MEAL_COOLDOWN_MS+1};
  const before=structuredClone({p,menu});
  const cooling=project(p,menu);
  assert.deepEqual(Object.keys(cooling),["hunger","physique","mealCooldownMs","mealMenuDay","meals"]);
  assert.deepEqual(cooling.hunger,hungerStatus(p.lastMealAt,now));
  assert.deepEqual(cooling.physique,physiqueStatus(p.height,p.weight));
  assert.equal(cooling.mealCooldownMs,1);
  assert.deepEqual(cooling.meals.map(m=>m.reason),["今日已售完","用餐後需間隔 60 分鐘","用餐後需間隔 60 分鐘"]);
  const ready=project(p,menu,now+1);
  assert.equal(ready.mealCooldownMs,0);
  assert.deepEqual(ready.meals.map(m=>m.reason),["今日已售完","現金不足",null]);
  assert.deepEqual(ready.meals[2],{...meal,reason:null});
  assert.equal(ready.mealMenuDay,today);
  assert.equal(project(player).hunger.key,"untracked");
  assert.deepEqual({p,menu},before);
});

test("M65 食堂主狀態：真 SQLite 共用餐點庫存唯讀投影，保留原順序與玩家獨立拒絕",()=>{
  const db=new DatabaseSync(":memory:");
  try{
    initDiningStockTables(db);
    const source=[meal,{...meal,key:"meal-second-1",menu:"second",stock:2}];
    ensureDiningRotation(db,source,today,()=>0);
    const initial=listedDiningMeals(db,source);
    assert.equal(initial.length,2);
    takeDiningStock(db,initial.find(m=>m.key===meal.key));
    const stock=listedDiningMeals(db,source);
    const before=db.prepare("SELECT total_changes() AS n").get().n;
    const a=project(player,stock),b=project({...player,money:0},stock);
    assert.deepEqual(a.meals.map(m=>m.key),stock.map(m=>m.key));
    assert.deepEqual(a.meals.map(m=>m.stock),stock.map(m=>m.stock));
    assert.equal(a.meals.find(m=>m.key===meal.key).reason,"今日已售完");
    assert.equal(a.meals.find(m=>m.menu==="second").reason,null);
    assert.equal(b.meals.find(m=>m.menu==="second").reason,"現金不足");
    assert.equal(db.prepare("SELECT total_changes() AS n").get().n,before);
    assert.deepEqual(listedDiningMeals(db,source),stock);
  }finally{db.close();}
});

test("M65 食堂主狀態：無角色空值、原查詢次序及例外不續查",()=>{
  const trace=[];
  const d={MEAL_COOLDOWN_MS,hungerStatus:(...args)=>{assert.deepEqual(args,[0,now]);trace.push("hunger");return "h";},physiqueStatus:(...args)=>{assert.deepEqual(args,[170,61]);trace.push("physique");return "p";}};
  const menu={map(fn){trace.push("menu");return [fn(meal)];}};
  assert.deepEqual(projectSnapshotDining(d,null,now,today,menu),{hunger:null,physique:null,mealCooldownMs:0,mealMenuDay:null,meals:[]});
  assert.deepEqual(trace,[]);
  assert.equal(projectSnapshotDining(d,player,now,today,menu).meals[0].reason,null);
  assert.deepEqual(trace,["hunger","physique","menu"]);
  trace.length=0;
  const error=new Error("原體格拒絕");
  assert.throws(()=>projectSnapshotDining({...d,physiqueStatus:()=>{throw error;}},player,now,today,menu),e=>e===error);
  assert.deepEqual(trace,["hunger"]);
});
