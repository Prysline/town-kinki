# M50 角色持久化最小介面（M4/M5）

基線 606299a59c5eef8e3a11d96bd4f26766cc5bafe2 / b224f6147cadef9c43c29a34c87a612881982562；#299 正式合併，合後回歸另行核證。

- createCharacterStore(db) 只使用原 db、原 characterFromRow 及原 get/save/add 函式完整本體。保留 SQL/參數/欄順序、JSON、nullish、拒絕及 undefined 回傳；不建立 DB、schema、transaction、時鐘、RNG 或其他資料權威。
- server 在原函式位置取得三個既有名稱；原所有呼叫點、mutateCharacter、snapshot、建角 HTTP、ACL、energyContext、afterSave、K點與其他領域 SQL 完全未改。逆向替換原 import 與原本體可逐字恢復 server。
- 新增兩個真 SQLite 記憶體測試（受控、非真人）：真 createCharacterData、原 Web schema fixture、讀回、兩帳號隔離、完整更新、K點與身分/created_at不覆蓋、預設、唯一/外鍵拒絕、caller commit/rollback；原完整 HTTP、SQLite 升級/重啟、跨域及 Chrome 測試不改。預期 1048，尚未實跑。
- A #153/#165/#279/#298 與 U #301 已核差分；不碰其本體或業務規則。回滾限定本切片，不變 schema。
