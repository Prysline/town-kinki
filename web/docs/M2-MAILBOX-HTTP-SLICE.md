# M2 信箱 HTTP 路由切片

固定 c18f56e8df68f3c8998c1ba7733500026e34424b / d462bbd51f94066499ff3c1e084d6fa4532ed47e。僅搬 /api/mail/send、/api/mail/delete 原 handler 內容，server 原順序、路徑、method/auth/onsen/character guards、HttpError、sendJson、gameNow、snapshot 不變；原 private-mail / gift-shop / SQLite 不變。路由注入原依賴，不建立第二份狀態權威。新增實際 SQLite handler 測試（snapshot/response 為受控替身，非 HTTP），原 HTTP/原版來源/回滾/重啟/權限/冪等測試保留。A #165 實際 server hunks 不在信箱路由，仍有 import/共同檔整合風險。與 M1 分開，雙CI待核，不合併。
