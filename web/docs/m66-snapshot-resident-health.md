# M66 居民體況、疾病及事件歷史主狀態投影（M4/M5）

基線 b9a8ca6545f81a90f30a36f2dfa0734abc4d25bf。snapshot 原連續 condition/health/healthEvents 三欄原表達式逐字移至 projectSnapshotResidentHealth、原位 spread，server 逆向全文一致。保留同一已結算角色、同一 now、身體→頭腦上限→體況→疾病覆蓋→健康→本人事件歷史的呼叫次序與例外；無角色空值、原 15 筆倒序與原 JSON 效果不改。每日疾病／事件 RNG、原結算、交易、稅基、溫泉 early return、身分與其他欄位不變。三個受控測試含真 SQLite 本人隔離及唯讀；既有真 HTTP/SQLite/Chrome/原版差分不改，不冒稱真人驗收。A #165/#279/#153 server 實際差分未改三欄，住宅企業區仍真重疊。回滾限本切片。
