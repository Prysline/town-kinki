# M56 共用遊戲時鐘與單機快轉 HTTP（M2/M4/M5）

基線 2b373c7b0a3dfb9ae47ee56e2708b45a56152875 / e244939a70c4d0073cd1ff5ecbfc97b930c967da。在原 solo-clock.mjs 增加共用 createGameClock(db,MODE) 組裝，沿用唯一持久偏移/原 initSoloClock、gameTimestamp、soloOffset、Date.now，仍在 DB 建立後及原 PRAGMA 前初始化。多人不建立/讀取單機時鐘，兩處 snapshot offset 原讀取位置不變，真 Session 時間不接遊戲時鐘。原快轉 HTTP 本體（除縮排）搬入 routes/solo-time.mjs；原 dispatch 位置、身分與入浴 guard、多人403/無角色409/限時事件409、原 preset 錯誤400、先原 SQLite 快轉提交再 snapshot、後段失敗不回滾均不變。server 可逆向全文還原；不改原 clock 寫入/上限、日期時區、schema、價格、RNG、UI 或遊戲規則。

新增三受控測試（真 SQLite/真時鐘、route 注入 trace 與回應替身，非正式 HTTP/真人），覆蓋單多時鐘隔離、重新組裝持久偏移、拒絕原序、提交後 snapshot/例外。原四 solo-clock 測試及所有原 HTTP/Chrome/其他測試保留，正式基線1058+3預期1061，未本機 checkout/test，待 Actions 原始證據。與 #310/#311 同 server 但原本體區段分離，正式交付前按最新基線精確同步。回滾限本切片。
