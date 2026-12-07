import test from "node:test";
import assert from "node:assert/strict";
import {createBankView} from "../public/modules/bank-view.js";

class Element {
  constructor(tag){this.tag=tag;this.children=[];this.value="";this.hidden=false;this.disabled=false;this.textContent="";this.className="";}
  replaceChildren(){this.children=[];if(this.tag==="select")this.value="";}
  append(...nodes){for(const node of nodes){if(this.tag==="select"&&!this.children.length)this.value=node.value;this.children.push(node);}}
}
const plans=[{payments:10,interestPercent:2,dailyPayment:102,totalRepayment:1020},{payments:20,interestPercent:4,dailyPayment:52,totalRepayment:1040}];
const row=(type,action,credit,debit,balance)=>({type,action,credit,debit,balance,occurredAt:1700000000000});
const money=n=>new Intl.NumberFormat("zh-TW").format(n)+" 元";
function fixture(){
  let state={mode:"multi",character:{money:123,bank:456},bankAccount:{termBalance:1000,lastInterestDay:"2026-12-07"},
    bankLoan:{active:false,maxPrincipal:1000,plans},bankTax:{lastAssessment:null,unpaidTotal:"0",unpaidPeriods:0},
    bankLedger:[row("ordinary","教室信用付款（受講料）",0,10,456),row("term","<玩家>",12,0,1000),row("ordinary","無變動",0,0,456)]};
  const nodes=new Map();
  const el=id=>{if(!nodes.has(id))nodes.set(id,new Element(id==="loan-plan"||id==="bank-ledger-filter"?"select":"div"));return nodes.get(id);};
  el("bank-ledger-filter").value="all";
  const view=createBankView({getState:()=>state,el,text:(id,value)=>{el(id).textContent=value;},money,document:{createElement:tag=>new Element(tag)}});
  return {el,view,get state(){return state;},set state(next){state=next;}};
}
test("M59 銀行顯示：原餘額、單多模式、定存及帳簿篩選與安全文字",()=>{
  const {el,view}=fixture();
  view.renderBank();
  assert.equal(el("bank-transfer-panel").hidden,false);
  assert.equal(el("bank-available-cash").textContent,"123 元");
  assert.equal(el("bank-available-balance").textContent,"456 元");
  assert.equal(el("term-balance").textContent,"目前定期存款：1,000 元");
  assert.equal(el("bank-interest-day").textContent,"最近已計息日期：2026-12-07");
  assert.equal(el("term-cancel").disabled,false);
  const list=el("bank-ledger-list").children[0];
  assert.equal(list.tag,"ol");assert.equal(list.className,"bank-ledger-list");
  const date=new Date(1700000000000).toLocaleString("zh-TW");
  assert.deepEqual(list.children.map(n=>n.textContent),[
    date+"｜普通存款｜教室信用付款（學費）｜支出 10 元｜餘額 456 元",
    date+"｜超級定期｜<玩家>｜入帳 12 元｜餘額 1,000 元",
    date+"｜普通存款｜無變動｜金額未變動｜餘額 456 元"]);
  assert.ok(list.children.every(n=>n.tag==="li"&&n.children.length===0));
  el("bank-ledger-filter").value="term";view.renderBank();
  assert.equal(el("bank-ledger-list").children[0].children.length,1);
  el("bank-ledger-filter").value="missing";view.renderBank();
  const empty=el("bank-ledger-list").children[0];
  assert.equal(empty.tag,"p");assert.equal(empty.className,"small");assert.equal(empty.textContent,"目前沒有符合條件的銀行交易紀錄。");
});
test("M59 銀行顯示：重讀主狀態、原跨期 BigInt 欠稅及未建稅務分支",()=>{
  const f=fixture(),{el,view}=f;
  view.renderBank();assert.match(el("bank-tax-status").textContent,/每週一依前次保存資產徵稅/);
  f.state={...f.state,mode:"solo",character:{money:7,bank:8},bankAccount:{termBalance:0,lastInterestDay:null},bankTax:{unpaidTotal:"9007199254740993",unpaidPeriods:2,lastAssessment:{day:"2026-12-07",assessmentBase:2000000,ratePercent:5,kpoint:3,due:900,paid:500,unpaid:400}}};
  view.renderBank();
  assert.equal(el("bank-transfer-panel").hidden,true);assert.equal(el("bank-available-cash").textContent,"7 元");
  assert.equal(el("bank-available-balance").textContent,"8 元");assert.equal(el("term-cancel").disabled,true);
  assert.equal(el("bank-interest-day").textContent,"尚無計息紀錄，將以首次讀取日期開始記錄。");
  assert.equal(el("bank-tax-status").textContent,"最近結算：2026-12-07｜稅基 2,000,000 元｜稅率 5%｜K 點 3｜應繳 900 元｜已繳 500 元｜本期未繳 400 元｜歷史累計未繳 9,007,199,254,740,993 元（2 期；不自動追繳）");
  f.state={...f.state,bankTax:null};view.renderBank();assert.equal(el("bank-tax-status").textContent,"尚未建立稅務快照。");
  f.state={mode:"multi",bankAccount:null};view.renderBank();assert.equal(el("bank-transfer-panel").hidden,false);assert.equal(el("bank-available-cash").textContent,"7 元");
});
test("M59 銀行顯示：原貸款選擇、報價、借款拒絕及清償狀態",()=>{
  const f=fixture(),{el,view}=f;
  view.renderBank();
  assert.deepEqual(el("loan-plan").children.map(n=>[n.value,n.textContent]),[["10","10 日（利息 2%）"],["20","20 日（利息 4%）"]]);
  el("loan-plan").value="20";view.renderBank();
  assert.equal(el("loan-plan").value,"20");assert.equal(el("loan-borrow").disabled,false);
  assert.equal(el("loan-quote").textContent,"借款額度：1,000 元，每日還款：52 元，全部 20 期總計：1,040 元。");
  el("loan-plan").value="invalid";view.updateLoanQuote();assert.equal(el("loan-borrow").disabled,true);
  f.state={...f.state,bankLoan:{active:true,plans,originalPrincipal:1000,dailyPayment:52,remainingPayments:3,totalOutstanding:156,missedAttempts:2}};
  view.renderBank();assert.equal(el("loan-borrow-form").hidden,true);assert.equal(el("loan-payoff").hidden,false);
  assert.equal(el("loan-borrow").disabled,true);assert.equal(el("loan-quote").textContent,"必須先清償目前的貸款，才能再次借款。");
  assert.equal(el("loan-status").textContent,"原始借款：1,000 元，每日還款：52 元，尚餘 3 期，待清償：156 元，歷史未繳次數：2。");
  f.state={...f.state,bankLoan:null};view.renderBank();assert.equal(el("loan-borrow-form").hidden,false);
  assert.equal(el("loan-payoff").hidden,true);assert.equal(el("loan-borrow").disabled,true);
  assert.equal(el("loan-quote").textContent,"目前沒有可借款額度，請先累積存款與工作經驗。");
});
