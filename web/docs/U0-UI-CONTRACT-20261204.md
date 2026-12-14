# U0／U1a UI 契約與首個視覺候選（2026-12-04）

狀態：初始靜態契約與 U1a 程式候選，非 U0 全部結案、非正式合併、非 Chrome 截圖證據。

## 固定來源
- 正式基線 5553cc6008ab304fdd83d340f86e1fcefaf4b21f / tree 2af0c632e851a76476c2d398fbfa5d1d061cea82；查詢時正式 push 47190979907 / #1 47190995617 均 queued，未以歷史綠燈替代。
- G 規劃 d48305374c2d878d5c1fcb69a78b226f8ff65274，#277 7390684984、7389179903；A #165 7390659267、7390597775；M #155 7390660512、7390546770；V #154 7390661357、7390563665。使用者確認 strict up-to-date、禁止 bypass 的最新各窗紀錄已讀；管理 API 未獨立核實，合併須刷新 exact base/tree/CI。
- ZIP c4440c001e68ea7f3cda838890d0d01ad4aa206a2d6e04d7812fa1c4576e25d5 本機實際解壓 SHA-256 核對五檔全同 G 規劃。兩 HTML 及三 PNG 已讀；首頁唯示意分頁 JS，主頁無 JS。原件不入 repo。PNG 1800x1325、1800x1826、780x4152。
- 已取正式 web/README.md、PROJECT-STATUS-AND-PLAN、MODULARIZATION-ROADMAP、M0 architecture/dependency map/public A–C、index/style/app/time-theme/town-home/server、home-ui/browser-viewport-smoke 原始檔案相關契約；大型文件與全量 DOM 動態引用尚未逐行完成稽核。

## U0 初步契約（以正式程式為準）
| 範圍 | 保留 |
|---|---|
| 入口 | #landing、#preview-town、#preview-map、#preview-map-status、唯讀 /api/town/preview；#auth #login-form #register-form、username/password autocomplete/required；#create #create-form、原版配點；#solo-lobby #solo-continue #solo-delete-details #solo-delete-form，角色名稱與 checkbox 二次確認 |
| 地圖 | 12x16 原版代碼、34px 格、/legacy-assets 原版像素素材、town-home FACILITY_PANELS/townCellAction、#town-map、#map-editor、#map-palette、#map-edit-feedback、#solo-starter-town。原始街區存檔空白；21格 Web 試玩配置不是歷史地圖。 |
| 角色 | #profile-view-tabs、#compact-status、#money/#bank、#body-energy/#brain-energy、#job-level-progress、體格、冷卻、薪資。#146 A 負責動態能量產品交付，不另做。 |
| 操作 | #facility-tabs、#facility-shortcuts、#result-dialog、#event-popup、#road-travel-status/#road-travel-arrive、#onsen-active-screen、#solo-time-panel；保留導覽、錯誤、忙碌/停用/hidden、結算和交易契約。 |
| 時間 | app.js townTimePhase(browserGameNow(),state.gameTimeZone) 設 root.dataset.townTime；time-theme.js morning/day/sunset/evening/night；style.css --town-* 原版地圖色碼與明暗語意不改。 |
| 架構 | index.html 單一 module app.js、/static/ 安全靜態服務支援 CSS；M #195 已正式合併，信箱模組不動。 |
| 測試 | home-ui.test.mjs 直接讀 HTML/CSS/app、browser-viewport-smoke.test.mjs 真 CDP 1440/768/375、npm test = node --test tests/*.test.mjs。原測試不變，不 force click/skip/todo。 |

## U1–U7 規格
原稿 tokens：header #204336、primary #295c45、背景 #f3f5ef、文字 #263b32、卡片白底/#dce3d7/12px、表單 7px、15px/1.5、桌面 1120px 參考；身體 #548362、頭腦 #6685a3 僅呈現規格，真上限來自正式資料。間距 4/8/12/16/24px 為 U 自主可逆建議；觸控 44px、明確焦點、不靠色彩唯一傳達、保留原生 disabled/hidden。先保留現行各時段 palette，後續另核對原版場景色與設計稿。手機地圖內水平捲動、常用三欄、資訊可收合及固定摘要不遮蓋操作；不重造狀態或交易入口。

## U1a 首批
新增 public/ui-shell.css，style.css 只在第一行加入 @import；選擇 CSS import 是為避開 A #165/#153 正於 HTML head 加競馬 stylesheet，且現有共用 CSS 在尾端/能量區有在途候選。使用限定 root/header/landing selector 讓既有 CSS 後載仍可按 specificity 套用，不改既有規則。實際變更為標頭最低高度、標題行高/副標對比、登出圓角與焦點、首頁卡片/登入註冊表單圓角與最小44px、明確焦點。所有既有時間主題變數、地圖、遊戲設施、能量、危險刪除、hidden/disabled 和 JS/API 不動。新增獨立靜態契約 test，不改現有測試。未宣稱完整首頁或主頁改版。

## 共同檔差分
已查詢 open PR 兩頁；A #165/#153 涉及 HTML head 競馬 link、CSS 尾部，#158 CSS 尾部，#146 CSS 能量區及角色 HTML；M #221/#218/#180/#208 改 app 或瀏覽器測試，#231/#239/#222/#216 無相關共用前端檔；#279 無共同前端。U 僅 style.css 第一行及獨立新檔，未要求其他窗停工。V 隔離 PR 不合併；#277/#278 管理與證據候選不覆寫。

## 證據限制與交付門檻
本機有 Chromium/Node 22，但 git ls-remote DNS 無法解析 github.com，未能取得完整 runtime checkout、未跑正式 Chrome 或完整 npm test；未取得改前/改後實際 1440/768/375 截圖，不用原稿冒充。靜態測試候選與 CI 狀態須依後續實際原始日誌判讀。U1a 暫留 Draft，待真正 Chrome 單機/多人、原始雙 CI、exact base/head/synthetic tree、完整測試、前後實際截圖核證後才可合併；如有本地/在途未推送檔案不可見，另行記錄。V 獨立驗證及真人驗收另計。下一批優先完成 U0/U1a 截圖證據與跨尺寸實測，再推 U2/其他 U1 切片。無需使用者重大決策。

## U1b：時間變色追加硬契約與 Chrome 證據工具
使用者追加確認（#280 7390991389）：U0–U7 全階段保留既有遊戲時間變色；07–10 morning、10–16 day、16–18 sunset、18–22 evening、22–07 night；保留時間權威、原版五個地圖色碼、頁面/標頭/固定摘要/按鈕的主題變化，原稿綠色不能固定覆蓋。單機快轉、多人伺服器時間與三視埠納入受影響切片驗收。現行原版 time-theme.test.mjs 不變。
本批新增獨立 web/tests/u1-time-theme-browser.test.mjs（亦由現行 npm test glob 執行）及 U 專用 PR workflow，對真正 baseline 與 synthetic candidate 各跑同一 Chrome 工具、固定 checkout SHA/tree、保存 PNG/manifest artifact 30日。使用隔離 SQLite clock offset 選擇單機時段，一次真實 5m 按鈕跨 07:00，其他時段為受控 fixture+真 server/Chrome reload；多人實際 register/create/logout/login，使用不同 browser timezone 檢查 server time；三視埠、鍵盤焦點、地圖192格及原圖、computed theme colors、bank tab；不使用強制點擊、不改原測試或既有 workflow。這不是自然長程或真人驗收；未涵蓋跨午夜實際快轉及每一時段的三視埠全排列，另待後續證據。獨立工具短期沿用既有 CDP startup/hit-test helper 的局部複本，避免改動 A/M 在途共同測試；將來成熟後與 M 協調共用，不建立產品第二套介面。
本次本機 GitHub DNS 仍失敗，無完整 checkout，新增工具尚未實際跑通。前一候選雙 CI 仍 queued，新增提交後以新 exact CI 為準。PNG 需從 Actions artifact 下載實讀；connector 不支援二進位下載時須明記，不將 artifact 存在冒稱目視驗收。無 runtime 變更。

## U1b.5：已執行的 Chrome、截圖證據與字型修正
- U1b.3 `9dc00c3c68315a15057e4d61b3491a700a0f3e0c` / tree `23defc4600390045615fb3d205408d88534f4769`：原始 Push 47201073281、PR 47201087177 雙1020/1020，visual 47201087165 改前/後各1/1。舊紅仍保留；不將舊證據等同新 tree。
- 實際下載並核對舊 artifact 15773362524（SHA256 7a04ebf615bc872a865a66e2c757ae1be572ef979740fe78e7be308e3dffcbb0）及新 artifact 15776783874（SHA256 2958f0b46f3adc73c95966495fdfc71fd382f6567995e02593223929c047ffb0），各32 PNG、2 manifest，CRC、圖尺寸、清冊及 bytes 一致。實際畫面改前與改後都出現大量繁中文字形方框；這是截圖證據的可讀性缺口，不能以自動測試綠燈取代目視。375px 首頁表單在首屏以下，後續 U2 須補表單視覺證據。原始證據見 #280 comment 7398352538。
- `5effef97a48eacb04984a371ea9358c59148a8f5` 只為 U 專用 visual workflow 增加 fonts-noto-cjk 安裝及 fontconfig 檢查，改前/後使用同一 runner，不改產品 CSS、時間主題、測試斷言或共用 CI。仍須原始 CI、實際新 PNG 核對繁中與布局，不提前宣稱修復成功。
- 正式基線前移至 `ab1396bdb3a6a2f4234127714e2cd5d01067647b` / tree `f30426a9930e3d5335f9ad3e4d556179dcb33a9a`（#278 V93–V96 證據文件），保留原版唯讀、完整既有測試、PR-only/strict/no bypass，待新精確同步雙 CI 及 visual 核證後才合併。此節記錄受控 Chrome，不是正式真人驗收。
