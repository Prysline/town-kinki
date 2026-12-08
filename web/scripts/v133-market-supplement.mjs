
test("V133 五市場真 HTTP/SQLite：同週期保留、午夜四市場及中午自販換檔",async()=>{
  const srv=await start("solo",undefined,null,{GAME_TIMEZONE:"Asia/Taipei"});
  try{
    const post=async(route,body)=>{const r=await api(srv.url,route,body);assert.equal(r.status,200,JSON.stringify(r.result));return r.result;};
    const get=async()=>{const r=await api(srv.url,"state");assert.equal(r.status,200);return r.result;};
    const sql=fn=>{const d=new DatabaseSync(join(srv.directory,"solo.sqlite"));try{d.exec("PRAGMA busy_timeout=5000");return fn(d);}finally{d.close();}};
    const localDay=new Date(Date.now()+8*3600000+86400000).toISOString().slice(0,10);
    const midnight=Date.parse(localDay+"T00:00:00+08:00")+86400000;
    const day2=new Date(midnight+8*3600000).toISOString().slice(0,10);
    const clock=target=>sql(d=>{assert.equal(d.prepare("UPDATE solo_clock SET offset_ms=? WHERE id=1").run(target-Date.now()).changes,1);});
    clock(midnight-5*60000);
    await post("character",{name:"V133市場居民",gender:"other",stats:defaultStats()});
    await post("move",{townId:3});
    for(const [column,symbol] of ["デパ","デパ2","自販機","販売1","問屋"].entries())await post("map/tile",{row:0,column,symbol});
    const tables=[["dining_rotation","day","dining_stock"],["retail_day","day","retail_stock"],["vending_rotation","period_key","vending_stock"],["fishing_stock_day","day","fishing_bait_stock"],["wholesale_day","day","wholesale_stock"]];
    const read=()=>sql(d=>tables.map(([key,col,stock])=>({key:d.prepare("SELECT "+col+" AS k FROM "+key+" WHERE id=1").get().k,rows:d.prepare("SELECT * FROM "+stock+" ORDER BY rowid").all()})));
    const assertKeys=(values,expected)=>assert.deepEqual(values.map(x=>x.key),expected);
    const first=await get();assert.equal(first.wholesaleAvailable,true);assert.equal(first.wholesaleGoods.length,120);assert.equal(first.vendingAvailable,true);assert.equal(first.vendingGoods.length,10);assert.equal(first.meals.length,60);assert.equal(first.retailGoods.length,220);
    const initial=read();assertKeys(initial,[localDay,localDay,localDay+"T12:00",localDay,localDay]);assert.ok(initial.every(x=>x.rows.length>0));
    // Controlled stock depletion, not claimed as a legal player purchase. Keep dining above its low-stock trigger.
    sql(d=>{for(const [i,[,,stock]] of tables.entries()){const q=i===0?"UPDATE "+stock+" SET remaining=0 WHERE rowid=(SELECT min(rowid) FROM "+stock+")":"UPDATE "+stock+" SET remaining=0";assert.ok(d.prepare(q).run().changes>0);}});
    const depleted=read();await get();assert.deepEqual(read(),depleted,"same-period GET must not refill stock");
    clock(midnight+5*60000);const next=await get();const daily=read();
    assertKeys(daily,[day2,day2,localDay+"T12:00",day2,day2]);
    assert.deepEqual(daily[2],depleted[2],"vending must not rotate at midnight");
    for(const i of [0,1,3,4])assert.ok(daily[i].rows.some(x=>x.remaining>0),"daily refill "+tables[i][2]);
    assert.equal(next.wholesaleGoods.length,120);assert.equal(next.vendingGoods.length,10);
    await get();assert.deepEqual(read(),daily);
    clock(midnight+12*3600000+5*60000);await get();const noon=read();
    assertKeys(noon,[day2,day2,day2+"T12:00",day2,day2]);
    for(const i of [0,1,3,4])assert.deepEqual(noon[i],daily[i],"no extra rotation at noon");
    assert.ok(noon[2].rows.some(x=>x.remaining>0));await get();assert.deepEqual(read(),noon);
    console.log("V133_MARKET_ROTATION "+JSON.stringify({counts:noon.map(x=>x.rows.length),initial:initial.map(x=>x.key),midnight:daily.map(x=>x.key),noon:noon.map(x=>x.key),controlledClock:true,controlledStock:true,naturalMarketRng:true,human:false}));
  }finally{await srv.stop();}
});
