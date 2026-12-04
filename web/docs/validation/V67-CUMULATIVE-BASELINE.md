# V67 cumulative baseline independent audit — DO NOT MERGE

2026-12-03. Historical baseline c18f56e8df68f3c8998c1ba7733500026e34424b / d462bbd51f94066499ff3c1e084d6fa4532ed47e (raw job 140607274314). Cumulative M formal 100131a727ac6e9d15bc32279c20b5557c1d4a49 / b61ae952d4f7e7a6a8a19bf2963e1e494c153e24, push 46936733191/job143660243194 and PR 46937131174/job143661575602, actual PR checkout 16fa12b842dbe8976d1bedbeb88eda07e25eb012 same tree, both 1009/1009, zero fail/skip/cancel/todo. Node 22.23.5; npm test = node --test tests/*.test.mjs.

Remote official moved to d735158ed7f9a378b8d406c5f084428dbd753323 / fd3f4258cfc8fe0cd4284a2c2c0c29f5d70bf9e4, other-window user-authorized #250 archive consolidation. PR run46950040489/job143708395989 actual checkout ecf7dba25bc09592441b30858a0b49cdad7a456d same tree; raw1009/1009, identical ordered TAP names. No run observed on actual merge SHA at audit time. This validation never merges original V PRs.

Recursive nontruncated tree audit: 117 discovered .test.mjs files across all three baselines; 992 historical TAP names retained by multiset (including duplicates), 17 added. Full raw names persisted separately. #250 adds exactly 431 evidence files, no existing blob changed or removed; frozen original CGI/Perl source unchanged. M cumulative added 10 frontend modules and 7 route modules; changed app.js/server.mjs and 24 existing test files. Browser/server test changes are additions (620/137 lines respectively); static UI assertions redirected to extracted modules and wiring checks added. This does not prove every assertion semantically equivalent; separate per-feature V evidence remains required. New tests include:

- M2 骰子 HTTP adapter：單次時鐘→真實交易提交→snapshot→response，重送不重複扣款
- M2 骰子 HTTP adapter：核心失敗原子回滾且不 snapshot，提交後 snapshot 失敗保留重送語義
- M1/M2 Chrome 骰子：真實地圖、取消／下注、遺失回應重試、三視埠、快轉及重啟
- M1 Chrome 職業介紹所：150職業、搜尋篩選、條件展開保留、實際應徵與薪資偏好
- Chrome M1：自販機真實地圖入口、原價結帳、獨立收據及移除建築
- Chrome M1：回收商店合法購入後冷卻、真出售買回、本人收據及三視埠
- Chrome M1：裝備屋原價購入、鍛造、出售與換裝真實 UI
- Chrome M1：多人禮品店真轉換寄送、雙方信件與三視埠
- Chrome M1：食堂雙菜單、實際用餐扣款庫存及冷卻
- Chrome：釣場模組真購餌、釣魚扣耐久、冷卻及重新載入
- 優惠券 HTTP handler 沿用 SQLite 交易、重送及錯誤邊界（受控 response）
- M2 crafting handler preserves debit, replay, rejection and snapshot order
- 釣魚 HTTP handler 原 SQLite 買餌、重送與兩動作拒絕契約（受控 response）
- M2 信箱 handler：實際 SQLite 收寄、快照時機、重送與錯誤契約
- M2 工作 HTTP：同交易升級獎金與薪資、第二帳簿寫入故障全回滾、重送冷卻與重啟
- M2 工作 HTTP：週一首請求冷卻拒絕仍保留既有獨立結息與前次稅基
- M2 食堂真 HTTP：角色儲存故障回滾共用庫存、原狀態與重新用餐

Historical V61 #244 PR46931080384/job143639538726 checkout fae682a9c9e3081a0b860aaa07398255c0835236 tree cc74fcf6d06428df92c6280b89309b013ef42f92 992/992. V63 #246 PR46931643525/job143641594959 checkout 613e064371942142286b8e0d6dceec88ea232ca6 tree a79677537d276d7d26d103f5647e9510d57b6c11 992/992. V64 #247 PR46931862254/job143642442582 checkout 4899c805b95d184b91ff2f2e89d936731a17a250 tree 2fce7f869f1aa7fd89090ad9d1352b40a8f4c70f 992/992. V62/V65/V66 exact PR full not located by head filter; historical specialty/push and red runs remain as originally recorded.

New branch-only workflow re-runs actual formal SHA in detached worktree, checks source blobs, test paths and exact TAP names/counts, with no modifications to default runtime/test/CI. Pending until raw log observed. No claim of new human acceptance or all old specialty tests on new formal tree.
