# M65 食堂與居民體格主狀態投影（M4/M5）

基線 35d80b173cab2e7c91d50c9ccab2c42bba75d58b。snapshot 原連續五欄 hunger/physique/mealCooldownMs/mealMenuDay/meals 原表達式逐字移至 projectSnapshotDining、原位 spread，逆向重建 server 全文一致。維持同一 updated/now/today/dailyMeals、原 60 分鐘與 1ms 邊界、售完→冷卻→現金不足優先序、原菜單及能力資料、無角色空值及例外順序。真庫存輪替、扣庫存、交易、原版公式、稅基、角色權威、時鐘及 HTTP 不改。新增三項受控測試含真 SQLite 庫存唯讀及玩家資產拒絕；原單／多人 HTTP、保存、重啟與來源測試保留，非真人驗收。A #165/#279/#153 實際 server 差分未改五欄；住宅地圖／企業實際重疊暫不拆。回滾限本切片。
