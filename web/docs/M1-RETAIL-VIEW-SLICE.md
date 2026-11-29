# M1 主要系統切片 03｜NPC 百貨顯示

固定正式 `c18f56e8df68f3c8998c1ba7733500026e34424b` / `d462bbd51f94066499ff3c1e084d6fa4532ed47e`。獨立於 #159/#161/#162，不含未合併候選。

- 只搬移 public/app.js 的 renderRetail 至 public/modules/retail-view.js；原 body 除外層縮排與新增一次同步 getState() 外逐字一致。getter 讀 app 唯一 state；原 DOM、商品／分類翻譯、搜尋、城鎮可用店別、百貨一／二選擇、空貨架、購物紀錄（排除自販）不改。
- 保留 app 的 renderShopTable、shopCartSelections、submitRetailPurchase、pendingRetailPurchase、requestId、confirm、api、render、notify、地圖入口與事件 listener。玩家商店仍在住宅 view；其收入／庫存、交易與住宅權限不動。server、retail.mjs、banking、SQLite、HTML/CSS 和原版均未修改。
- 來源參照 master command.pl::depart_gamen2/depart_gamen、buy_syouhin2/buy_syouhin_hanbai/buy_syouhin：店別分流、共享購買流程；既有 phase31-department-checkout.md 與 retail.mjs 的 API/庫存/信用卡契約不重新定義。
- home-ui 保留原斷言並指向真實新模組，新增 factory/事件/結帳接線；擴充原 Chrome 建角→銀行→百貨→背包案例，使用真貨架 SKU、中文搜尋、無匹配/清空、實際買入收據及1440/768/375px 搜尋與收據保持。原有 HTTP/SQLite 測試保留。預期仍為117測試檔、992原名稱，實際CI待核。
- #158 A 股票實際 hunks 觸及 api、地圖返回、全域 render、銀行接線與 Chrome 同檔較早區段；本切片不動這些行。#159/#161 共用 import 和測試檔須於合併前重新比對，不自行整合；#165 企業來源不混入。
- 回滾：不合併本獨立 Draft 或另經授權 revert。受控 Chrome 非真人；不修改既有P1稅務缺陷。

## 靜態測試接線補正（第4批）
首版 91f61925/a7af76a5 Push46266606864/job141357873899、PR46266631178/job141357947698 實際雙981/992，11失敗皆為原 app.js 靜態讀取位置（合成擷取終點、9商品翻譯、共用結帳）。原 Chrome 與其他981項通過。此次只修11測試檔的讀取位置／合成擷取終點，保留原測試名稱、regex、交易與負向斷言；沒有改 runtime 或刪除斷言。V #174 76cf924359fcf6397623afd7e978896a6c22c3b2 / f92241290dc58fdfc2596bad57a4de54af70e183 專用 run46267149451/job141359541147 原始15節點 DOM/schema/SQLite 三視埠差分通過，受控非真人；一般 CI 仍因舊11項靜態斷言紅燈，不冒稱新版全量。新候選 CI 待核。
