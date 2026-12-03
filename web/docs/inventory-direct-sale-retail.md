# A13.48 普通持有物出售：百貨持有列估價橋接

固定前一候選 881b794fe44d5fe89bf49d3fe8250bc83fb2a90c。原版規則沿用 inventory-direct-sale-source.mjs；此批不增加公開 HTTP 或交易。

- retail.mjs L301–355：實際購物儲存 f31（成交金額／耐久），續購重算加權 f31；不使用 f17、目錄價格、轉售來源價。
- inventory-life.mjs L8–59：本人持有列按 source_line，已使用次數與 last_used_at_ms 取 SQLite usage overlay；日制仍以購入日起算。保留原版秒級差分，Web 估價另外不早於既有毫秒冷卻。
- 僅核證百貨來源 __web_retail__ 的讀取切片；先排除健康保險、信用卡、未寄禮、原版唯讀及其他待核來源。不表示原版禁止信用卡出售，也不等於其他來源不能出售。
- itemId 為 SQLite 不重用主鍵，與 sourceLine 同時回傳；尚未建立交易回執或原版有序跨來源選擇，不得直接將此投影當成公開可售清單。
- 新測試使用實際原版目錄、真 buyRetailItem、SQLite 本人與他人、f31、購入等待、受控使用 overlay、日制有效期、唯讀及特殊來源拒絕；不是 HTTP/Chrome 或真人。CI 未執行前不宣稱通過。
- 後續核證其他來源、同名順序與不可售來源的阻擋語義，接交易內銀行 actor hook、afterSave、回執、現金與物品原子更新、故障重啟及 HTTP/UI/Chrome。不以此切片宣稱一般持有物完整可玩。

## A13.50 玩家商店來源補件

- 固定上一候選 8210430f270f63335e68f7e8e52995e7afb93b32。原版 command.pl L2010–2017 同城回饋、L2157–2167 初次購入 f31 以成交額減回饋除以耐久，對應 player-store.mjs 的 netCost 與 ownedFields[31]。實際 buyPlayerStore 取得 __web_store__ 持有列；估價沿用同一讀取投影，保留舊 retail-only export 契約。兩來源清冊仍不能作跨來源原版有序選擇或公開可售清單。
- 新測試以既有住宅商店 fixture 真實兩買家結帳、同城回饋與無回饋、實際 f31、本人 itemId/sourceLine、60 秒等待、受控 usage overlay、毫秒冷卻、唯讀及異常價格拒絕。未有新 CI 前不宣稱通過。
- 來源警示：command.pl 的續購段 L2073–2094 在計算 tanka 前明寫 $tanka = 0；現 Web retail/player-store 續購使用舊 f31 加權。此次只讀取 Web 實際已保存 f31，不宣稱續購入價本身已與 Perl 等價，不改購買或回饋規則；需獨立重現 Perl 續購與既有測試，再決定具體相容修正。
- 釣獲可能保存空白 f31；合成、禮物、回收等來源仍須分別查證，不默認零價；原版唯讀、保險、信用卡、未寄禮仍排除。未新增出售交易、HTTP/UI 或銀行 hook。