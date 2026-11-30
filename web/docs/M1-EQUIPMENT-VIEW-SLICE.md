# M1 主要系統切片 07｜裝備屋顯示

固定正式 c18f56e8df68f3c8998c1ba7733500026e34424b / d462bbd51f94066499ff3c1e084d6fa4532ed47e，獨立候選。

- renderEquipment 搬至 modules/equipment-view.js。原 DOM、價格、同名持有、購買條件、倉庫、換裝、出售、鍛造選項與報價、交易歷史保留。原 state 每次讀取對應 getState()，尤其鍛造 change handler 不捕獲過時餘額。app 保留 submitEquipmentAction、pendingEquipmentAction、requestId、confirm、api、render、地圖入口。
- 原版 hanbai.cgi::hanbai/buy/soubi/soubi_do/soubi_uru/kajiya/kajiya_do 與 dat_dir/soubi.cgi、既有 src/equipment.mjs / HTTP tests；鍛造費威力*10000+耐久*1000 不改，裝備/戰鬥核心及資料庫不改。
- 原靜態測試斷言依責任改讀新模組、保留同名拒買及鍛造選項。追加真 Chrome 合法建角/地圖、購入、鍛造、出售、再購入/換裝、交易收據、三視埠、移除建築仍保留裝備；不直接寫SQLite，非真人。預期117檔993項，實際CI待核。
- 不混入 A/V 及其他 M 候選，無 schema/HTML/CSS/交易公式改動；合併前重核同檔測試及 import。
- 回滾：不合併或經授權 revert。
