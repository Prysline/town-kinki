# M2 公路 HTTP

固定正式 c18f56e8df68f3c8998c1ba7733500026e34424b / d462bbd51f94066499ff3c1e084d6fa4532ed47e。僅搬 road/start、road/arrive；原權限、clock、RNG、錯誤及 SQLite 交易、snapshot 順序不變，逆向還原 server 全文一致。新增真 SQLite、固定時間巴士扣款、提前抵達/他人抵達拒絕、重送及結果測試，response/snapshot受控，非真人。原 HTTP/SQLite/來源測試保留。CI待核，未整合；不合併即可回滾。
