# M55 共用身分與 Session（M4/M5）

基線 75c68888930a2f1acf0d434f97147f8de120204c / 64f1c7788d765755611007ed731270bbdae87c5f。將原 sessionHash/passwordHash/getSoloUser/parseCookies/getUser/newSession/clearSession 本體逐字搬移至共用工廠，使用同一伺服器 DB、MODE/COOKIE/COOKIE_SECURE。保留真正 Date.now、randomBytes、SHA256/scrypt、Cookie 格式與解析、期限嚴格大於、登出刪除、單機唯一身分及原交易所有權。登入／註冊／登出 HTTP、Origin/Host/入浴 guard、帳號驗證、timingSafeEqual、遊戲時鐘及 schema 不變；server 逆向還原全文相等。

新增兩項受控真 SQLite 及真 session clock/RNG 測試（最小 schema、回應替身，非真人或正式 HTTP）：多人 token/雜湊/期限/兩帳號/登出及單機唯一玩家/呼叫方 rollback/模式 DB 隔離。原真 HTTP/SQLite/Chrome 回歸保留；未在本機執行產品測試。預期正式1058+2=1060，須 Actions 原始核證。回滾限本切片。
