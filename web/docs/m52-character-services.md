# M52 角色交易及建角 HTTP 共用服務（M4/M5）
正式基準 0a7c1b2e28e77b3f7e8aaa0990ecfeee5008fc19 / 1b584439502e7a45711a2ad4a266db350ff38b7d（#302 已正常正式收錄）。與 #304 居民投影獨立，皆改 server 不同本體；合併前按原差分同步，禁止整 blob 覆蓋。
- mutateCharacter 原函式完整搬入 createCharacterMutator，同一 db/get/save/recoverEnergy/gameNow/HttpError；在 HttpError 初始化後、第一個 route factory 前綁定，原所有呼叫未變，無其他初始化前引用。BEGIN IMMEDIATE 在 try 外、原缺角色409、一次gameNow、energyContext預設resident、同步回呼、save、afterSave、COMMIT、原 ROLLBACK/rethrow；不新增巢狀交易、時鐘/RNG、schema或權威。
- 原建角 safeCharacterName、gender、已有角色409、原 engine validation 400、add、snapshot及 sendJson200 完整搬入 createCharacterRoute，server原dispatch位置、前置Origin/Host/auth/activeOnsen guard、原例外處理不動；使用原actor、原時鐘與真 engine、無資料自帶actor，無新增交易/原子性。
- server逆向逐字還原、既有兩個角色store測試逐字保留，追加3項受控真 SQLite 測試：交易時序/回傳/能量/K點/同筆提交，缺角色/回呼/SQL保存/afterSave失敗及巢狀BEGIN拒絕/呼叫方所有權，建角驗證與actor/唯一/clock/snapshot。建角直接handler測試非真HTTP/真人；原完整HTTP/Chrome回歸照常。原1048+3預期1051非已實跑；原紅保留。回滾限定本切片。
