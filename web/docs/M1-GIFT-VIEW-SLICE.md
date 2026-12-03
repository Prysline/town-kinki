# M1 主要系統切片 08｜禮品店顯示

固定正式 c18f56e8df68f3c8998c1ba7733500026e34424b / d462bbd51f94066499ff3c1e084d6fa4532ed47e。獨立候選，不帶其他 M/A/V PR。

- 僅搬 renderGiftShop 至 modules/gift-view.js；除外層縮排與同步 getter 外逐字保留。轉換數量、50,000 現金提示、寄件者輸入驗證、份數、附信文字、可用建築、歷史及 callback 不改。app 保留 submitGiftAction、pendingGiftAction、requestId、confirm、api、render、notify、地圖入口；獨立 mailbox renderer 不動。
- 原版 gifutoya.cgi::gifutoya/gifutoya_do、command.pl::gift_souhu_syori 與既有 src/gift-shop.mjs、既有 HTTP/SQLite 寄禮及信箱測試為交易契約。不修改資產、原33欄、收寄件權限、信箱/資料結構或玩法。
- home-ui 原斷言改讀真實新模組，加接線核查。追加真 Chrome 多人合法建角、合法 HTTP 自販機取得、真 UI 轉換及寄禮、兩方角色/信件、三視埠；只在臨時 DB 配置地圖，不注入角色資產，受控非真人。預期117檔993項，CI待核。
- A企業/股票及 V 工作線不混入。server、schema、HTML/CSS 不改，其他 M 候選共用 import/測試檔整合前重核。
- 回滾：不合併或經授權 revert。


第6批：首版 Push 46401534198/job141788957564、PR 46401568063/job141789072023 原始990/993；兩個靜態測試的原斷言改至實際 gift-view.js。Chrome 全量轉換原測試誤認 sourceLine 消失；依未改動 src/gift-shop.mjs::convertToGift，moved===remaining 時同列改為ギフト，現在核對同 sourceLine、類別、不可再轉換、事件結果。原交易、雙方郵件與視埠斷言保留。僅測試／文件，雙CI待核。
