# M84 靜態資源 HTTP 共用介面
固定正式 3792ef05aa9d43b4844d933cb5c387ceb8c78616 server.mjs fb6418404e4f0edb3650348f100b999aa077f90b L407–428、439–441，safeFile 原函式逐字搬移至 http-static.mjs，由 createStaticFileSender(STATIC_ROOT) 保持同根目錄身分；移出 extname/sep，原三 GET 分派與共用 HttpError、sendJson、catch 次序不改。原路徑解碼、字串前綴 containment、八種 MIME、存在檢查、寫頭後 readFileSync、CSP/nosniff、static HTML/JS/CSS no-store、舊圖像政策保留。此為 Web 既有 HTTP 契約，非原 CGI 規則或新安全硬化；不聲稱解決符號連結或既有檔案系統競態。原 AP-05 Chrome cache assertions 及全部測試保留，不修歷史重載紅。
三新增受控測試：真暫存檔八種 MIME/bytes/cache、安全標頭及 400/404/相鄰路徑/共用錯誤；真正式 HTTP 首頁/JS/CSS/原圖、GET 分派/JSON 錯誤/無角色。原圖來源 img/button/item.png 6dd790e5f2633d743ebfb15074efb41fe885f78e、img/house/kamakura.gif c15bace85070311352d3f9f188fc5fe0df87aaec，原封不改。A165/279/347 server patch 不重疊此函式/分派，保留 A 契約。必要雙 CI 尚待核證，非真人；回滾僅本四檔。

## M85 相容修正及正式前移
原 Push 48856475321/job150235480135、PR 48856514110/job150235623761 均 1133/1134；TAP 8 appearance.test.mjs 原安全 CSP 靜態斷言仍指 server.mjs，實際標頭已在 http-static.mjs。三新增 M84 測試皆通過，保留原圖示測試名、其餘原斷言、原 CSP 正則，改查真模組並新增 import/factory wiring 斷言；既有真 HTTP 完整 CSP 測試不改。同步正式 #349 6e59fca0075bd1f75fac55ed3e41fcefa8d479ce（僅新增 V 獨立證據文件），保留原四葉 runtime/HTTP 測試（本文件增補），不改安全政策。此為待新 CI 的候選，不以舊綠或本次紅替代。
