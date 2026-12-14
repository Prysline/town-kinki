# M59 銀行顯示共用介面（M1/M5）
基線 9db8c6b25310a779e4832bb874ac036b208e9c3c / b7b29e2c20af93947baa6ec49a87e35a3d028ee2。原 updateLoanQuote/renderLoan/renderBank 三本體逐字搬移，僅注入原 getState/el/text/money/document 及原帳簿翻譯 import，原 state 仍唯一權威。app 原 renderBank 呼叫、兩個 change listeners、交易 action、回執、HTML/CSS、原始稅基及銀行後端不動；原三本體正反一致，app 逆向全文相等。保留原選擇、表單狀態、跨期 BigInt 欠稅、帳簿次序/篩選、安全 textContent、日期格式及空/缺資料契約。
原 home-ui 兩條銀行現金/餘額 regex 原字面轉讀真模組，新增真 wiring 及原 listeners 斷言，其餘不動。新增三項 DOM 替身受控測試，非真 Chrome/真人。原 1063 項全量回歸維持，新增三項預期 1066，須 CI 原始核證。回滾限本切片。
