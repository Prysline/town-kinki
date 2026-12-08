# V84 — #236 訓練 HTTP 模組累積獨立差分

DO NOT MERGE. 只新增驗證工作流程及本紀錄，不修改 runtime 或原測試。

- before #261: 85697004a3cb4d10129d6489824ee2f6852576ea / 3278d40755bc89332c534abbce968861f9ba15d5
- after #236: e3a79a71f1c82fedda92d810df666143ef09a352 / 9ad5d1fc9b070fcb70a873f0168cf8bdca9435b6
- 凍結原版 f74e077780ed96f9b271f66e5afe63037c7c7403 / 6d2c623bdddaa347c2db0ad53063eb737717f0a5
- 核對三種原版課程資料 blob、共用規則、銀行、信用卡、正式 HTTP 與 Chrome 測試檔完整保留；前後完整執行 training/server/browser-readiness/browser-viewport-smoke，核對 TAP 名稱與順序，預期僅增加 adapter 契約一項。自動化 Chrome 不等於真人。
- 歷史 V03 星期一現金訓練稅基測試由原封存 blob e2b88b808db23362a654a9867037e73f26bbb6c7 原封重跑，before/after 分離 job、fail-fast false，不吞掉非零 exit，不弱化、不以其他綠燈抵銷。受控時鐘/RNG/資產，真 HTTP/SQLite；不等同正式真人驗收。
- 執行結果待原始 CI 核證；不能因 #236 已合併就推定歷史稅務問題消失。
