# M94 一般住宅房間寫入 HTTP
基線 d247fee03d00d79360849a8e373cf1eda415965e；M2/M4/M5，接續 #360。原 server 三 POST body 精確搬移，保留本人 user.id、原參數、config/post 在 try 中取一次 gameNow、delete 不取時鐘、原 400、真交易完成後 snapshot/roomResult。原 GET /api/house/visit、remodel、auth/Origin/body/bath、房間 domain/SQL、原版 original_house.cgi/town_lib.pl 及既有真 HTTP 不改。A #165 實際企業/family room domain 與 dispatcher guard 相鄰； guard 必須原位留在三 path 前，後續同步由各窗按精確差分處理，不移入新 adapter 或重建 ACL。
新增三受控真SQLite測試：本人設定及跨帳跨城/rollback、訪客留言五秒及屋主公告、刪文權限及無時鐘；snapshot witness 另起交易確認原提交已結束，不是真人或新完整HTTP。原 rooms.test/server.test 保留。僅 GitHub Actions，待雙必要原始核證。
