# V13｜百貨 renderer 正式與 M #172 獨立 Chrome 差分
正式 c18f56e8/d462bbd5；候選 91f61925a071688289e66cf6be217c3dbb1ccf04 / a7af76a5b45d4eaef3a08946203e67f275c7e5b5。沿用已實跑真 Chrome helper，受控時鐘/RNG/UUID、合法建角地圖配置，不寫 SQLite。未配置、兩店、日文/繁中/分類搜尋、空結果、購物車數量及店別切換、取消、真購買回應遺失、同請求碼重試、手機與重啟；逐節點完整貨架/收據 DOM、即時表單狀態、全 schema、百貨/背包/角色/銀行/地圖相關 rows 前後差分。非真人，尚待 CI；禁止合併。

首輪 9bfcbf1b / bcc5f8f1 專項 46266852697/job141358639707：正式基線前11個節點已執行，V fixture 錯等 result-dialog；app notify(error=true) 優先 showInlineFeedback，應等待原本 checkout 下方 operation-feedback.error 的「回應遺失」。只修等待實際錯誤提示，保留真 commit、同碼重送、資產與完整差分斷言；舊紅燈保留。
