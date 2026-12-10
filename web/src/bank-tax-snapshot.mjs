// Same SQLite tax-state authority; caller owns transaction and settlement order.
export function createBankTaxSnapshot({assertDay,MAX_BALANCE}) {
  function currentAssetBase(db,userId) {
    const row=db.prepare(
      "SELECT c.money,c.bank,a.term_balance,l.daily_payment,l.remaining_payments " +
      "FROM characters c LEFT JOIN bank_accounts a ON a.user_id=c.user_id " +
      "LEFT JOIN bank_loans l ON l.user_id=c.user_id WHERE c.user_id=?"
    ).get(userId);
    if(!row) throw new Error("稅務角色不存在");
    const amounts=[row.money,row.bank,row.term_balance??0,row.daily_payment??0,row.remaining_payments??0];
    if(amounts.some(n=>!Number.isSafeInteger(n)||n<0))
      throw new Error("資產快照含有不正確的金額");
    const [money,bank,term,payment,remaining]=amounts.map(BigInt);
    const net=money+bank+term-payment*remaining;
    if(net>MAX_BALANCE) throw new Error("稅基資產超出安全範圍");
    return Number(net<0n?0n:net);
  }
  function ensureTaxState(db,userId,today) {
    const existing=db.prepare("SELECT * FROM bank_tax_state WHERE user_id=?").get(userId);
    if(existing) return existing;
    // 首次升級或新建角色：今天只建基準，不徵收任何過往日期的稅。
    const assessmentBase=currentAssetBase(db,userId);
    db.prepare("INSERT INTO bank_tax_state(user_id,assessment_base,snapshot_day) VALUES(?,?,?)")
      .run(userId,assessmentBase,today);
    return {user_id:userId,assessment_base:assessmentBase,snapshot_day:today};
  }
  function refreshBankTaxSnapshot(db,userId,today) {
    assertDay(today);
    const prior=ensureTaxState(db,userId,today);
    if(prior.snapshot_day>today) return;
    const base=currentAssetBase(db,userId);
    db.prepare("UPDATE bank_tax_state SET assessment_base=?,snapshot_day=? WHERE user_id=?")
      .run(base,today,userId);
  }
  return {ensureTaxState,refreshBankTaxSnapshot};
}
