# M60 銀行主狀態讀取投影（M4/M5）
基線 f49998140dafda41908b53e2984ff33cf2a767c8。原 snapshot 的 bankAccount/bankTax/bankLoan/bankLedger/bankTransferRules 五欄連續表達式原樣搬移至 projectSnapshotBank，於原 legacyPlayerIcon 之後、currentJob 之前展開；原鍵順序、真銀行讀取、本人 user.id/currentJob、多人才提供轉帳規則及未建角預設不變。server 逆向全文相等。稅基刷新仍在住宅投影之後/residents 之前；不改原權威、SQL、日期、交易、時鐘或其他 overview，亦不移動有副作用的讀取。
新增三項受控真 SQLite 測試（最小角色 fixture、原 initBankTables、原讀函式及 trace/故障注入），含本人隔離、跨期 BigInt 欠稅、貸款、100 筆帳簿、欄序、無角色/空帳戶及呼叫方交易。非正式玩家驗收。預期正式1067+3=1070，須原始 CI 核證；回滾限此切片。
