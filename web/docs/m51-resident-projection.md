# M51 居民主狀態第一切片（M4/M5）
固定正式 4d5159021f38b7e20b2c9131b2d5893763567d00 / 521d8f48fbff09fa8262abcd4738076871c8dbf8。與 #302 角色持久化候選獨立，不依賴其尚未正式收錄的模組。
- 搬移原居民 SELECT name / town_id / 排除本人 / ORDER BY name / LIMIT 50，以及 currentJob 六欄 DTO 與原 jobWorkCount 餘數公式。同一 SQLite 連線、原 snapshot 呼叫位置、原 user/updated guard、原 tax snapshot 後居民查詢與 return 內 job 投影位置；原其他 overview、clock/RNG/transaction/snapshot/mutate 不動。
- 原 server 兩處替換及 import 逆向可逐字還原；不改 UI/HTTP/schema/資料權威。新增兩項受控測試（真 SQLite 名單、純 DTO），不更動舊回歸；正式1046+2預期1048。非真人驗收。
- A #153/#165/#279/#298 最新實際 server hunks 未觸本次居民查詢/職業 DTO；#302 另有同檔非重疊角色存取，合併前精確同步。正式 #1 歷史 U2a wheel 紅保留，由 V 診斷，現行必要保護不變。回滾限定本切片。
