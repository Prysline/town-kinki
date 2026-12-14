// Read-only bank snapshot fields. Keep the original evaluation order and the caller-owned tax refresh and transaction.
export function projectSnapshotBank({db,bankOverview,bankTaxOverview,bankLoanOverview,bankLedger,BANK_TRANSFER_LIMIT,NEW_MEMBER_DAYS,NEW_MEMBER_TRANSFER_LIMIT},user,updated,currentJob,MODE){
  return {
    bankAccount: updated ? bankOverview(db,user.id) : null,
    bankTax: updated ? bankTaxOverview(db,user.id) : null,
    bankLoan: updated ? bankLoanOverview(db,user.id,currentJob) : null,
    bankLedger: updated ? bankLedger(db,user.id) : [],
    bankTransferRules: MODE === "multi" && updated ? {
      maxAmount: BANK_TRANSFER_LIMIT, newMemberDays: NEW_MEMBER_DAYS,
      newMemberMaxExclusive: NEW_MEMBER_TRANSFER_LIMIT
    } : null
  };
}
