# A13.48 普通持有物出售：百貨持有列估價橋接

固定前一候選 881b794fe44d5fe89bf49d3fe8250bc83fb2a90c。原版規則沿用 inventory-direct-sale-source.mjs；此批不增加公開 HTTP 或交易。

- retail.mjs L301–355：實際購物儲存 f31（成交金額／耐久），續購重算加權 f31；不使用 f17、目錄價格、轉售來源價。
- inventory-life.mjs L8–59：本人持有列按 source_line，已使用次數與 last_used_at_ms 取 SQLite usage overlay；日制仍以購入日起算。保留原版秒級差分，Web 估價另外不早於既有毫秒冷卻。
- 僅核證百貨來源 __web_retail__ 的讀取切片；先排除健康保險、信用卡、未寄禮、原版唯讀及其他待核來源。不表示原版禁止信用卡出售，也不等於其他來源不能出售。
- itemId 為 SQLite 不重用主鍵，與 sourceLine 同時回傳；尚未建立交易回執或原版有序跨來源選擇，不得直接將此投影當成公開可售清單。
- 新測試使用實際原版目錄、真 buyRetailItem、SQLite 本人與他人、f31、購入等待、受控使用 overlay、日制有效期、唯讀及特殊來源拒絕；不是 HTTP/Chrome 或真人。CI 未執行前不宣稱通過。
- 後續核證其他來源、同名順序與不可售來源的阻擋語義，接交易內銀行 actor hook、afterSave、回執、現金與物品原子更新、故障重啟及 HTTP/UI/Chrome。不以此切片宣稱一般持有物完整可玩。

## A13.50 玩家商店來源補件

- 固定上一候選 8210430f270f63335e68f7e8e52995e7afb93b32。原版 command.pl L2023–2027 同城回饋、L2157–2167 初次購入 f31 以成交額減回饋除以耐久，對應 player-store.mjs 的 netCost 與 ownedFields[31]。實際 buyPlayerStore 取得 __web_store__ 持有列；估價沿用同一讀取投影，保留舊 retail-only export 契約。兩來源清冊仍不能作跨來源原版有序選擇或公開可售清單。
- 新測試以既有住宅商店 fixture 真實兩買家結帳、同城回饋與無回饋、實際 f31、本人 itemId/sourceLine、60 秒等待、受控 usage overlay、毫秒冷卻、唯讀及異常價格拒絕。未有新 CI 前不宣稱通過。
- 來源警示：command.pl 的續購段 L2084–2091 在計算 tanka 前明寫 $tanka = 0；現 Web retail/player-store 續購使用舊 f31 加權。此次只讀取 Web 實際已保存 f31，不宣稱續購入價本身已與 Perl 等價，不改購買或回饋規則；需獨立重現 Perl 續購與既有測試，再決定具體相容修正。
- 釣獲可能保存空白 f31；合成、禮物、回收等來源仍須分別查證，不默認零價；原版唯讀、保險、信用卡、未寄禮仍排除。未新增出售交易、HTTP/UI 或銀行 hook。

## A13.50.1 有序候選與來源補核
- 新增內部 read-only resolvePurchasedDirectSaleCandidate，呼叫端必須提供同一帳號的完整有序持有列（含未核／不可售來源），檢查明確 itemId + sourceLine、同名／類別、軟等待後續掃描、硬冷卻阻擋、未核或無正額列阻擋及選中列不符拒絕，不自動替換成另一件。尚未公開交易或 UI。
- 真實玩家商店與百貨同名購入測試同時證明 sourceLine 分區不等於購入時間順序；故 helper 不自行排序，既有 heldInventoryRows 排序只作本次受控案例，正式整合前須確認跨來源原版順序並接入完整權威，不宣稱已核跨來源時間順序。
- 保持原版唯讀及健康保險獨立權威；依現有 legacy-credit.mjs 的 effect='クレジット' 判定，四種信用卡均維持出售暫排除。新增真實購入四卡測試。
- 加入原版 command.pl L2084–2091 完整續購入價片段 Perl 執行測試，固定有無回饋、舊價非零與舊價零，單獨核證原版 tanka 歸零；不把測試當作已修復 Web 加權公式。兩者需要再核完整 33 欄序列及續購日／回行為後修真正差異。
- 新測試尚未取得原始 CI；受控 fixture 非真人、非正式出售。

## A13.50.2 回收購入來源
- 原版 recycle.cgi L148–163 從回收列取完整 f31、非食物轉為リサイクル、購入時間重設、支付 f31 × 耐久後原欄位入庫；L409–425 回收賣方達20萬上限時重算八成單價。現 Web recycle.mjs::sellToRecycle / buyFromRecycle 保存同一持有列 f31，故讀取 allowlist 新增 __web_recycle__。未改回收店交易、30分鐘／日制滿一日／20萬元上限及貨架契約。
- 新測試從受控合法 Web 持有列（舊 recycle fixture）走真實 sellToRecycle 與 buyFromRecycle，原價50萬、賣方20萬、買方16萬、f31=32000、一般估價60秒等待，回收店在同時間仍拒絕；本人 itemId/sourceLine、資產/回執無新變更。不是玩家直接出售、不是原版自然經營或 HTTP/Chrome。
- 一般估價亦明確排除名稱クーポン，不覆蓋實體優惠券專用出售。收到禮品 Web 路徑會把 f31 歸零，釣獲空白 f31 等其他來源仍須原版逐項核對，不能把零／空白當成任意正額出售。