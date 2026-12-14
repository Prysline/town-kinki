# V89 A13.39 原版公路 RNG 修正後獨立回歸（DO NOT MERGE）
- 正式基線 e3a79a71f1c82fedda92d810df666143ef09a352 / 9ad5d1fc9b070fcb70a873f0168cf8bdca9435b6；受測 A 5efcaa8b0dce42b335d1ea935233d1d0e22bbb68 / 4bcdd3482ee04ab8f8ddc304389155f3e208703c；凍結原版 f74e077780ed96f9b271f66e5afe63037c7c7403 / 6d2c623bdddaa347c2db0ad53063eb737717f0a5。
- 原封 V51、V48、V03 各獨立 job；舊 fixture 紅燈照實保留，不以適配綠燈抵銷。
- 新 V51 生成副本僅在徒步迷路原隊列末補 [10,0] 事故抽樣及 [4,3] 未使用目的地抽樣，源自 town_lib.pl/town_maker.cgi 可達次序。原預期目的地、事故旗標、鍛鍊、完整 RNG 消耗、回執、重啟及所有斷言保持不變，反向替換驗證其他字元完全相同。其餘4案例不改。原版 message() exit 使事故兼迷路不再執行第二抽樣。A 自有 road-travel.test 另獨立重跑，不冒稱 V 自寫 oracle。
- 受控 RNG/時鐘/貨架/真 HTTP/SQLite/Chrome，非真人；Web 明確選車、原子預算結果和全域 Perl RNG 串流差異尚未消案。
- 只寫 V branch；禁止合併。