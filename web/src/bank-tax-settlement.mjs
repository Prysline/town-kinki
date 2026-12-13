// Original weekly assessment; caller owns the transaction and interest/loan/tax/snapshot ordering.
export function createWeeklyTaxSettlement({BANK_TAX_DAY,calculateWeeklyTax,recordBankEntry}){
  function settleWeeklyTax(db,userId,today,now,prior) {
    // 原版只有跨日登入恰逢星期一時才徵稅，缺席星期一不補課。
    const day=new Date(today+"T12:00:00Z");
    if(Number.isNaN(day.getTime()) || day.getUTCDay()!==BANK_TAX_DAY ||
        prior.snapshot_day>=today) return null;
    if(db.prepare("SELECT 1 FROM bank_tax_assessments WHERE user_id=? AND tax_day=?")
      .get(userId,today)) return null;
    const character=db.prepare("SELECT * FROM characters WHERE user_id=?").get(userId);
    const kpoint=character.kpoint??0;
    const tax=calculateWeeklyTax(prior.assessment_base,kpoint);
    const paid=character.bank>=tax.due?tax.due:0;
    const unpaid=tax.due-paid;
    const balance=character.bank-paid;
    // Web 安全差異：不足額整筆暫不扣款，保留未繳紀錄；不產生負存款、不自動追繳。
    if(paid>0) {
      db.prepare("UPDATE characters SET bank=? WHERE user_id=?").run(balance,userId);
      recordBankEntry(db,userId,"ordinary","每週納稅"+(tax.discount?"（K 點折扣）":""),
        paid,0,balance,now);
    }
    db.prepare(
      "INSERT INTO bank_tax_assessments(user_id,tax_day,assessment_base,kpoint,rate_percent,gross,discount,due,paid,unpaid,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)"
    ).run(userId,today,prior.assessment_base,kpoint,tax.ratePercent,tax.gross,tax.discount,
      tax.due,paid,unpaid,now);
    return {...tax,paid,unpaid,taxDay:today};
  }
  return {settleWeeklyTax};
}
