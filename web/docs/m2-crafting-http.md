# M2 合成屋 HTTP 路由

正式基線 `c18f56e8df68f3c8998c1ba7733500026e34424b`，tree `d462bbd51f94066499ff3c1e084d6fa4532ed47e`。僅搬移原 crafting/make handler 本體，保留原 dispatch/ACL、clock、400 錯誤、原 SQLite 交易及 snapshot 順序。逆向移除 import、wiring、dispatch 後 server 全文一致。原 HTTP 持久化、33 欄、重送、失敗回滾與來源測試保留；新增真 SQLite handler 受控 response/snapshot 測試，非真人。CI 待核證。未混合其他候選；不合併即可回滾。
