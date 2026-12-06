# M53 主狀態居民結算（M4/M5）

基線 c0e51b020289aba57a54a0b057cf42ec136fa29d / acfb07fefd40ea01f46cf8d7c132990fd2c2fb0e。只抽出 snapshot() 活躍入浴 early return 之後、食堂輪替之前的居民結算原文；保持 gameNow/calendarDay 在原入口，銀行原交易 → load → recoverEnergy → maxBody/maxBrain → settleDailyHealth → 原五欄保存條件 → 原 lastEventDay 判斷 → 同 Math.random / MODE 及事件原交易 → reload。原銀行、事件、角色 store 仍是唯一權威；不新增 transaction、時鐘或 RNG，不將 snapshot 視為純讀取。入浴分支、各市場輪替、地圖、稅基及 overview 原位置不變。server 可逆逐字復原。與 #306 交易/建角切片獨立，日後精確同步。
新增三項受控呼叫 trace（依賴替身、非真 SQLite 或真人）；既有銀行/健康/事件真 SQLite、HTTP/Chrome 全回歸保持。原1050+3預期1053，非已跑結果；若 #306 先正式，需重新同步及核對原1053+3。回滾限本切片。
