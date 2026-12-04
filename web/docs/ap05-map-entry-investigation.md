# AP-05 玩家 C8 地圖入口異常｜A 窗調查（2026-12-05）

使用者實際點擊 C8 溫泉收到「尚未移植或尚無對應 Web 入口」；不得以既有 B5 Chrome 綠燈否定。起點正式 196309b069b83df2c2033119bda0e225648a0c9e/tree 8f9f856eeaeb89cfc0c04c58809f82c0978eb7ba，#148 及 #156 已合併。

## 已核與尚缺

- 凍結 unit.pl L172–181 原版符號為「温泉」。正式 town-map.mjs describeTile("温泉") → key 温泉、label 溫泉、category facility、image onsen.gif；town-storage.mjs publicTownMap 直接展開描述；server snapshot 只改已匹配住宅的 label/image；town-home.js 對應 onsen-panel，app.js 點擊會切 facility pane 並 focus。該精確配對下不應得到 unavailable；目前不能重現使用者的實際 C8，不宣稱根因確診。
- Repository 四份 log_dir/townlog0～3.cgi 均為 0 bytes (e69de29...)。Web 配置寫入 SQLite town_maps，bootstrap 不覆蓋既有資料。B5 是 Web 單機試玩配置，不是原版或使用者 C8。未取得部署 URL、執行版本、玩家四城 SQLite/API cell，無法核實實際配置、部署或資源混版。
- 已確認共同風險：API JSON 已 no-store，但 unversioned HTML/JS/CSS safeFile 原未送 Cache-Control。此切片加入 no-store，保留圖片/CSP/其他路徑，防止之後重用舊靜態程式。不能由此推定使用者當時確實載入舊資源；已存在的舊快取仍需一次完整重載。未修改溫泉規則、原版、資料庫或稅務。
- 另確認原版 unit.pl L166 的「キャラ」是 C 聯賽入口，正式 map descriptor 已有且 C 聯賽 #121 已有 panel/API，但 FACILITY_PANELS 缺該 key，必定返回 unavailable。接回 c-league-panel，保留現有明確「進入／更新 C 聯賽」按鈕與賽季觸發，不由地圖導航偷偷開季。股票/競馬尚在 A 候選，拍賣/社交/個人檔案/問卷等不因有圖示而冒充完成；役場為另待來源及功能範圍核對。
- 現有 home-ui 對已接原版符號與 panel 靜態矩陣仍保留；追加受控 Chrome 實際透過合法 map/tile、move、重載，在四個城鎮各配置兩個溫泉（含 C8）及 C 聯賽，對真實 API raw/key/label/category/image、實際 map click/焦點/八浴池及無入浴、無自行開季作回歸。原有 B5 入浴／重載／出浴完整測試原封保留。此為新隔離存檔的測試配置，不是玩家實際四城資料或真人驗收。CI 尚待原始核證。

## 仍須取得玩家現場資料

保留出錯畫面，確認所在城鎮、執行部署與版本；讀取同一頁面的 /api/state 只擷取 map.source、townId、C8 的 raw/key/label/category/image，及四城溫泉格子（不要分享整份角色/會話資料）；比較實際載入與伺服器最新 /static/town-home.js、app.js、index.html 的內容。以真實證據區別舊部署、快取混版、非預期地圖資料或其他問題。未取得現場證據前不得銷 AP-05 玩家紅燈。