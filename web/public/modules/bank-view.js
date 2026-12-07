import {displayBankLedgerAction} from "../game-display-translations.js";

// Bank presentation only: the current snapshot, event registration and transaction actions remain in app.
export function createBankView({getState,el,text,money,document}){
  function updateLoanQuote() {
    const state=getState();
    const loan=state?.bankLoan;
    const selection=el("loan-plan");
    const chosen=loan?.plans.find(p=>String(p.payments)===selection.value);
    const submit=el("loan-borrow");
    if (!loan || loan.active || !loan.maxPrincipal || !chosen) {
      submit.disabled=true;
      text("loan-quote",loan?.active ?
        "必須先清償目前的貸款，才能再次借款。" :
        "目前沒有可借款額度，請先累積存款與工作經驗。");
      return;
    }
    submit.disabled=false;
    text("loan-quote","借款額度：" + money(loan.maxPrincipal) +
      "，每日還款：" + money(chosen.dailyPayment) +
      "，全部 " + chosen.payments + " 期總計：" + money(chosen.totalRepayment) + "。");
  }
  function renderLoan() {
    const state=getState();
    const loan=state?.bankLoan;
    const select=el("loan-plan");
    const previous=select.value;
    select.replaceChildren();
    for(const plan of loan?.plans ?? []){
      const option=document.createElement("option");
      option.value=String(plan.payments);
      option.textContent=plan.payments+" 日（利息 "+plan.interestPercent+"%）";
      select.append(option);
    }
    if (loan?.plans.some(x=>String(x.payments)===previous)) select.value=previous;
    const form=el("loan-borrow-form");
    form.hidden=Boolean(loan?.active);
    const payoff=el("loan-payoff");
    payoff.hidden=!loan?.active;
    if (loan?.active) {
      text("loan-status","原始借款：" + money(loan.originalPrincipal) +
        "，每日還款：" + money(loan.dailyPayment) +
        "，尚餘 " + loan.remainingPayments + " 期，待清償：" +
        money(loan.totalOutstanding) +
        (loan.missedAttempts ? "，歷史未繳次數：" + loan.missedAttempts : "") + "。");
    } else {
      text("loan-status","目前無未清償貸款。評估最高額度：" +
        money(loan?.maxPrincipal ?? 0) + "。");
    }
    updateLoanQuote();
  }

  function renderBank() {
    const state=getState();
    el("bank-transfer-panel").hidden = state.mode !== "multi";
    const account = state.bankAccount;
    if (!account) return;
    text("bank-available-cash",money(state.character.money));
    text("bank-available-balance",money(state.character.bank));
    renderLoan();
    text("term-balance", "目前定期存款：" + money(account.termBalance));
    text("bank-interest-day", account.lastInterestDay
      ? "最近已計息日期：" + account.lastInterestDay
      : "尚無計息紀錄，將以首次讀取日期開始記錄。");
    const tax=state.bankTax;
    const lastTax=tax?.lastAssessment;
    const totalUnpaid=BigInt(tax?.unpaidTotal??"0");
    const arrears=totalUnpaid>0n
      ? "｜歷史累計未繳 " + money(totalUnpaid) + "（" + tax.unpaidPeriods + " 期；不自動追繳）"
      : "｜目前沒有歷史未繳稅款";
    text("bank-tax-status", (!tax ?
      "尚未建立稅務快照。" : !lastTax ?
      "每週一依前次保存資產徵稅；資產 100 萬元以下免稅。既有玩家不補課更新前的稅款。" :
      "最近結算：" + lastTax.day + "｜稅基 " + money(lastTax.assessmentBase) +
      "｜稅率 " + lastTax.ratePercent + "%｜K 點 " + lastTax.kpoint +
      "｜應繳 " + money(lastTax.due) + "｜已繳 " + money(lastTax.paid) +
      (lastTax.unpaid ? "｜本期未繳 " + money(lastTax.unpaid) : "")) +
      (tax ? arrears : ""));
    el("term-cancel").disabled = account.termBalance <= 0;
    const target = el("bank-ledger-list");
    target.replaceChildren();
    const filter = el("bank-ledger-filter").value;
    const rows = (state.bankLedger || []).filter(
      item => filter === "all" || item.type === filter
    );
    if (!rows.length) {
      const empty = document.createElement("p");
      empty.className = "small";
      empty.textContent = "目前沒有符合條件的銀行交易紀錄。";
      target.append(empty);
      return;
    }
    const list = document.createElement("ol");
    list.className = "bank-ledger-list";
    for (const item of rows) {
      const li = document.createElement("li");
      const who = item.type === "ordinary" ? "普通存款" : "超級定期";
      const date = new Date(item.occurredAt).toLocaleString("zh-TW");
      const amount = item.credit > 0 ? "入帳 " + money(item.credit) :
        item.debit > 0 ? "支出 " + money(item.debit) : "金額未變動";
      li.textContent = date + "｜" + who + "｜" + displayBankLedgerAction(item.action) + "｜" +
        amount + "｜餘額 " + money(item.balance);
      list.append(li);
    }
    target.append(list);
  }

  return {renderBank,updateLoanQuote};
}
