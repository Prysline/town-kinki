# M61 共用瀏覽器 API（M1/M5）
基線 91d0e27c7f1375e455568733f559308f5768d6a2。原 async api 本體逐字搬入 createApiClient（只增外層依賴與縮排），app 逆向全文相等。保留 GET/POST 以 undefined 判斷、原 JSON/header/same-origin、response.json 先於 HTTP error 判定、原錯誤訊息/status/例外、原 shouldReturnToTown/receipt key/await 順序及結果物件。fetch 以呼叫時原全局函式轉發，保留既有真 Chrome 回應遺失注入；不捕捉/重送已提交動作、不新增 state 或交易權威。returnTownFor/pending receipts/原 render、通知、30秒輪詢不動。
既有 stock-return-ui 靜態斷言原字面轉讀真模組，增 import/wiring，原輪詢及規則斷言保留；新增三受控 fetch/response替身測試（非真 HTTP、Chrome 或真人），原 shouldReturnToTown/returnReceiptKey 真實作。預期當前正式1070+3=1073，須原始CI。回滾限本切片。
