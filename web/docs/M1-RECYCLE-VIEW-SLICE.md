# M1 主要系統切片 06｜回收商店顯示

固定正式 c18f56e8df68f3c8998c1ba7733500026e34424b / d462bbd51f94066499ff3c1e084d6fa4532ed47e。獨立候選，不帶其他工作窗。

- 僅搬 renderRecycle 原函式至 modules/recycle-view.js；外層縮排與同步 getter 之外保持逐字一致。原有建築可用狀態、二手貨架、本人可出售物、冷卻提示、報價、收據 DOM 及買賣 callback 不變。app 仍持有 pendingRecycleAction、submitRecycleAction、confirm、requestId、api、render、地圖接線。
- 原版 recycle.cgi 的 resycle/resycle_do/baikyaku/baikyaku_do、50件貨架、200000回收上限、30分鐘冷卻，現有 src/recycle.mjs 與既有 HTTP/SQLite tests 為交易契約。7天、日制等待、資產與共享貨架規則不改。
- home-ui 原斷言保留並讀實際新模組；追加 Chrome 真合法 HTTP 建角後地圖配置、真自販機取得回數制商品、法定單機快轉、真 UI 冷卻禁止、出售、買回、金額及本人持有物與收據、三視埠及重新載入。無直接寫入 SQLite；自動化非真人。預期117檔993項，實際CI待核。
- A #165 企業、住宅店鋪及問屋後端與 #158 股票不混入；server/SQLite/HTML/CSS、資產權威均不改。其他 M 候選共用 import/測試檔整合前另比對。
- 回滾：不合併或經授權 revert。
