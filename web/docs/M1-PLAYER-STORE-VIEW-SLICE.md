# M1 主要系統切片 04｜住宅玩家商店顯示

固定正式 c18f56e8df68f3c8998c1ba7733500026e34424b / d462bbd51f94066499ff3c1e084d6fa4532ed47e；獨立候選，不帶 #172/#159/#161/#162。

- 僅移動 renderRoom 的 current.type === "1" 分支，住宅 owner/slot/城鎮 guard、其他室內留言/外部連結、openRoom、buyFromPlayerRoom、setPlayerRoomPrice、pendingPlayerStorePurchase、requestId、API、render/notify 不改。原 DOM 與事件順序保留；state 即時讀取改為 getState()，避免把全域更新後的付款報價鎖在舊 snapshot。問屋 callback 仍依序選 houseId、goToFacility、renderWholesale。
- 原版 original_house.cgi::omise/my_syouhin、command.pl::buy_syouhin_hanbai/buy_syouhin 由既有 src/player-store.mjs 與 wholesale/rooms/housing 契約持有，不重寫店主收入、同城回饋、信用卡、庫存、交易與資料結構。
- 原有 home-ui 與 i18n-visible-audit 斷言維持，僅改讀實際新模組及加接線/動態 getter。追加實際 Chrome 多人 HTTP setup（測試資料庫固定空地與問屋、屋主資產），UI 店主改價、訪客隔離、數量選擇、真實購買、交易收據、SQLite 屋主銀行、1440/768/375及頁面重新載入；既有 server/player-store 交易測試保留。受控非真人，預期117檔993項，實際 CI 待核。
- A #165 目前 74dfc93a 涉及住宅企業的 renderHouses、建造/改裝與銀行等實際 hunks；本切片僅 renderRoom type1 顯示，不改上述區段或 A/V 分支。#158 股票與其他 M 切片共同 import/測試檔合併前重新比對。
- 回滾：不合併或另經授權 revert。原版/正式分支唯讀，無 schema、交易或玩法修改。
