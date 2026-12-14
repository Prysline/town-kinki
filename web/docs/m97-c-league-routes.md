# M97 C 聯賽 HTTP adapter
基線 f5ed7d708e4674bb2f7451c9f0812a12e86e56b6；M2/M4/M5。原 server L527–540 的 open/train/play 原體搬移；保留 getCharacter 先於格式及時間、open 不另包 domain error、train/play 的 gameNow/calendarDay 位於 try 外、原 400、真 domain actor、snapshot 次序及回應鍵。原 auth/Origin/body/bath、game.cgi/town_ini.cgi、c-league.mjs/SQL/稅基/RNG 與原真 HTTP 不改。A165/A279 與 U336 最新差分未修改三入口；與其他 M 候選同 server import/factory 附近，正式前移時須精確重放，非整檔覆蓋。
新增三受控真 SQLite 測試：open 拒絕及跨季、培育資產/重送/故障回滾、零能力真 domain/RNG 勝利/重送/冷卻/跨帳隔離；snapshot witness 另開 transaction 確認原提交先完成。不是新增遊戲規則或真人驗收，原 c-league.test/server.test 全保留。僅 GitHub Actions，待新雙必要原始核證。
