// Existing bank daily settlement; the caller owns the SQLite transaction and actor hook.
export function createBankDailySettlement({ensureAccount,ensureTaxState,calculateInterest,BANK_RATES,safeSum,recordBankEntry,applyDailyLoanRepayment,settleWeeklyTax,refreshBankTaxSnapshot}){
  function applyInterest(db, userId, today, now) {
    const character = db.prepare("SELECT bank FROM characters WHERE user_id=?").get(userId);
    if (!character) return null;
    const account = ensureAccount(db,userId,today);
    const taxState=ensureTaxState(db,userId,today);
    if (account.last_interest_day >= today) return { ordinary:0, term:0, applied:false };
    const ordinaryInterest = calculateInterest(character.bank,BANK_RATES.ordinary);
    const termInterest = calculateInterest(account.term_balance,BANK_RATES.term);
    const ordinaryBalance = safeSum(character.bank,ordinaryInterest);
    const termBalance = safeSum(account.term_balance,termInterest);
    db.prepare("UPDATE characters SET bank=? WHERE user_id=?").run(ordinaryBalance,userId);
    db.prepare("UPDATE bank_accounts SET term_balance=?,last_interest_day=? WHERE user_id=?")
      .run(termBalance,today,userId);
    if (ordinaryInterest) recordBankEntry(db,userId,"ordinary","普通存款利息",0,ordinaryInterest,ordinaryBalance,now);
    if (termInterest) recordBankEntry(db,userId,"term","超級定期利息",0,termInterest,termBalance,now);
    const repayment = applyDailyLoanRepayment(db,userId,today,now);
    const tax=settleWeeklyTax(db,userId,today,now,taxState);
    refreshBankTaxSnapshot(db,userId,today);
    return { ordinary:ordinaryInterest, term:termInterest, applied:true,
      ...(repayment ? { repayment } : {}), ...(tax ? { tax } : {}) };
  }
  return {applyInterest};
}
