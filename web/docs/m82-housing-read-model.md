# M82 住宅讀取模組契約
從正式 107770c5b2cb3e1cd7896fcac060418adffca7b3 的 housing.mjs b7b4cb3a9ea57502a611b44a6aafa7642890868b 逐字移出 listHouses / listHouseEvents / listHouseRemodelEvents，原公開 export 為相同函式身分；TOWNS 依賴隨原函式移動。SQL、DTO、排序、歷史限制、拒絕及所有權條件不變。原版 town_ini.cgi 253dc9314449da27161f4f8e99db8e5e698b8ffd L58–65、command.pl 56ab47085701368c2812f8a676a7fe3910406570 L210–218、original_house.cgi 0d53e52265d1adb44012185a532b532d44b218a1 L1163–1197 及 M70 原報價契約維持；Web SQL 歷史 DTO 不是原 CGI 私人存檔移轉。
不碰 server/snapshot 住宅地圖、房間、A 企業 kind、資產或原交易/初始化/資料表；三新增受控真 SQLite 測試（真住宅交易及受控歷史量）與原 HTTP/Chrome 測試保留；必要雙 CI 待驗。
