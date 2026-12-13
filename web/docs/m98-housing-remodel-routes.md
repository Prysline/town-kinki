# M98 一般住宅改裝 HTTP adapter
基線 563e09585050e9f0ea096c2a5485063407a2653e。接續 #360/#362，原 remodel body 精確移入既有 housing-lifecycle factory，保留原 user.id、image/interiorRank、try 內 gameNow、400、提交後 snapshot 與 houseRemodelResult。dispatcher 原 path block 保留：A #165 的 extraBuildingKind 拒絕必須在 return handleHouseRemodel 之前，不能移到普通住宅 domain 或省略。當前正式無企業功能，沒有新增或改動企業判定。原住房價格、SQL、地圖、交易、來源及既有 HTTP/單元測試不改。
新增三真 SQLite 受控測試：外觀現金費用與原土地識別、室內升降級完整費用、越權/無效/晚期 SQL 失敗/地圖不一致回滾；snapshot witness 另起交易確認原提交已結束。非真人驗收或新完整 HTTP；僅 GitHub Actions 待雙必要原始核證。
