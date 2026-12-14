# M1 主要系統切片 05｜自動販賣機顯示

固定正式 c18f56e8df68f3c8998c1ba7733500026e34424b / d462bbd51f94066499ff3c1e084d6fa4532ed47e。獨立候選，未帶其他 M/A/V PR。

- 僅搬移 renderVending 原函式至 public/modules/vending-view.js；除縮排、同步 getState() 外逐字保留。自販機有無建築、原貨架、週期、中文名稱、獨立收據與空畫面不變。app 的 renderShopTable、購物車、submitVendingPurchase、pendingVendingPurchase、requestId、confirm、api、render、地圖入口均保留。
- 已讀原版 command.pl::hanbai（dat_dir/jihanki.cgi、控制首行、原商品抽選、信用卡、刷新時刻），Web src/vending.mjs、既有 server/vending tests。價格、庫存、刷新、金流、RNG、信用卡與角色資料仍由原後端處理；不藉模組化調整任何原版規則。
- home-ui、shop-effects-ui、item-translation 保留原斷言並改讀實際新模組，原交易斷言仍在 app。追加真 Chrome 建角、合法 map/tile 配置、實際地圖入口、原貨架選購、現金與庫存、獨立收據、三視埠及移除建築後刷新仍保留收據（受控自動化，非真人）。預期117檔993項，CI 待核。
- A #165 3a960a49 已修改企業、player-store、wholesale 等核心；本切片不碰這些區段，不更動 bank/server。A #158、其他 M 共用 import/測試檔整合前重核。
- 回滾：不合併候選或經授權 revert；正式及 master 唯讀。
