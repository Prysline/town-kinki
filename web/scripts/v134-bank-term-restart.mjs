
test("V134 真 HTTP/SQLite 成功定存、全額解約、程序重啟及多人隔離",async()=>{
  const mode=process.env.V134_MODE;
  assert.ok(["solo","multi"].includes(mode));
  const dir=mkdtempSync(join(tmpdir(),"town-v134-term-restart-"));
  // UTC, fixed noon, controlled funds, no natural accumulation claim. Use actual server process.
  const env={GAME_TIMEZONE:"UTC",NODE_OPTIONS:"--import=data:text/javascript,Date.now%3D()%3D%3E1796817600000%3BMath.random%3D()%3D%3E0.5%3B"};
  let srv,owner,guest;
  const launch=()=>start(mode,undefined,dir,env);
  const post=async(route,body,cookie,status=200)=>{let x=await api(srv.url,route,body,cookie);assert.equal(x.status,status,route+" "+JSON.stringify(x.result));return x;};
  const state=async(cookie)=>{let x=await api(srv.url,"state",undefined,cookie);assert.equal(x.status,200);return x.result;};
  const summary=x=>({money:x.character.money,bank:x.character.bank,term:x.bankAccount.termBalance,ledger:x.bankLedger.map(y=>({type:y.type,action:y.action,debit:y.debit,credit:y.credit,balance:y.balance}))});
  const restart=async()=>{await srv.stop({preserveData:true});srv=null;srv=await launch();};
  try{
    srv=await launch();
    if(mode==="multi"){
      owner=(await post("register",{username:"v134termowner",password:"v134-term-owner-test"})).cookie;
      guest=(await post("register",{username:"v134termguest",password:"v134-term-guest-test"})).cookie;
    }
    await post("character",{name:"V134定存甲",gender:"other",stats:defaultStats()},owner);
    if(guest)await post("character",{name:"V134定存乙",gender:"other",stats:defaultStats()},guest);
    await srv.stop({preserveData:true});srv=null;
    const db=new DatabaseSync(join(dir,mode+".sqlite"));
    try{assert.equal(db.prepare("UPDATE characters SET money=5000000,bank=1000000 WHERE name=?").run("V134定存甲").changes,1);}finally{db.close();}
    srv=await launch();
    const initial=summary(await state(owner)),guestInitial=guest?summary(await state(guest)):null;
    assert.equal(initial.money,5000000);assert.equal(initial.bank,1000000);assert.equal(initial.term,0);
    assert.equal(initial.ledger.length,0);
    const deposit=summary((await post("bank/term",{action:"deposit",units:2},owner)).result);
    assert.equal(deposit.money,3000000);assert.equal(deposit.bank,1000000);assert.equal(deposit.term,2000000);
    assert.equal(deposit.ledger.length,1);assert.equal(deposit.ledger[0].credit,2000000);
    await restart();assert.deepEqual(summary(await state(owner)),deposit);
    if(guest)assert.deepEqual(summary(await state(guest)),guestInitial);
    await post("bank/term",{action:"cancel",amount:1},owner,400);
    assert.deepEqual(summary(await state(owner)),deposit);
    const cancel=summary((await post("bank/term",{action:"cancel"},owner)).result);
    assert.equal(cancel.money,5000000);assert.equal(cancel.bank,1000000);assert.equal(cancel.term,0);
    assert.equal(cancel.ledger.length,2);assert.equal(cancel.ledger[0].debit,2000000);
    await restart();assert.deepEqual(summary(await state(owner)),cancel);
    await post("bank/term",{action:"cancel"},owner,400);
    assert.deepEqual(summary(await state(owner)),cancel);
    if(guest){assert.deepEqual(summary(await state(guest)),guestInitial);await post("bank/term",{action:"deposit",units:1},undefined,401);}
    await srv.stop({preserveData:true});srv=null;
    const saved=new DatabaseSync(join(dir,mode+".sqlite"),{readOnly:true});
    try{assert.deepEqual(saved.prepare("PRAGMA foreign_key_check").all(),[]);assert.equal(saved.prepare("PRAGMA integrity_check").get().integrity_check,"ok");}finally{saved.close();}
    console.log("V134_TERM_RESTART "+JSON.stringify({mode,initial,deposit,cancel,restarts:2,guestIsolated:!!guest,duplicateCancelRejected:true,controlledClock:true,controlledFunds:true,human:false}));
  }finally{if(srv)await srv.stop();rmSync(dir,{recursive:true,force:true});}
});
