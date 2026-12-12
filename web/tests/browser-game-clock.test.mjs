import test from "node:test";
import assert from "node:assert/strict";
import {createBrowserGameClock} from "../public/modules/browser-game-clock.js";

test("M93 前端共用時鐘：初始化兩次真時鐘取值、時間差與倒退下限",()=>{
  const values=[100,103,105,99,110];
  const clock=createBrowserGameClock(()=>{assert.ok(values.length);return values.shift();});
  assert.equal(clock.browserGameNow(),102);
  assert.equal(clock.browserGameNow(),100);
  assert.equal(clock.browserGameNow(),107);
  assert.deepEqual(values,[]);
});

test("M93 前端共用時鐘：伺服器時間重同步、單機快轉與零值保留",()=>{
  let real=1000,calls=0;
  const {browserGameNow,syncGameClock}=createBrowserGameClock(()=>{calls++;return real;});
  assert.equal(calls,2);
  syncGameClock(5000);
  assert.equal(calls,3);
  real=1025;
  assert.equal(browserGameNow(),5025);
  syncGameClock(65000);
  assert.equal(browserGameNow(),65000);
  real=1010;
  assert.equal(browserGameNow(),65000);
  syncGameClock(0);
  assert.equal(browserGameNow(),0);
  real=1015;
  assert.equal(browserGameNow(),5);
});

test("M93 前端共用時鐘：nullish 回退取值次序與獨立實例",()=>{
  const values=[100,101,200,203,208,300,302,305];
  const clock=createBrowserGameClock(()=>{assert.ok(values.length);return values.shift();});
  clock.syncGameClock(undefined);
  assert.equal(clock.browserGameNow(),205);
  clock.syncGameClock(null);
  assert.equal(clock.browserGameNow(),303);
  assert.deepEqual(values,[]);
  const other=createBrowserGameClock(()=>900);
  assert.equal(other.browserGameNow(),900);
  other.syncGameClock(10);
  assert.equal(other.browserGameNow(),10);
});
