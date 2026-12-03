# A13.48 普通持有物出售：百貨持有列估價橋接

固定前一候選 881b794fe44d5fe89bf49d3fe8250bc83fb2a90c。原版規則沿用 inventory-direct-sale-source.mjs；此批不增加公開 HTTP 或交易。

- retail.mjs L301–355：實際購物儲存 f31（成交金額／耐久），續購重算加權 f31；不使用 f17、目錄價格、轉售來源價。
- inventory-life.mjs L8–59：本人持有列按 source_line，已使用次數與 last_used_at_ms 取 SQLite usage overlay；日制仍以購入日起算。保留原版秒級差分，Web 估價另外不早於既有毫秒冷卻。
- 僅核證百貨來源 __web_retail__ 的讀取切片；先排除健康保險、信用卡、未寄禮、原版唯讀及其他待核來源。不表示原版禁止信用卡出售，也不等於其他來源不能出售。
- itemId 為 SQLite 不重用主鍵，與 sourceLine 同時回傳；尚未建立交易回執或原版有序跨來源選擇，不得直接將此投影當成公開可售清單。
- 新測試使用實際原版目錄、真 buyRetailItem、SQLite 本人與他人、f31、購入等待、受控使用 overlay、日制有效期、唯讀及特殊來源拒絕；不是 HTTP/Chrome 或真人。CI 未執行前不宣稱通過。
- 後續核證其他來源、同名順序與不可售來源的阻擋語義，接交易內銀行 actor hook、afterSave、回執、現金與物品原子更新、故障重啟及 HTTP/UI/Chrome。不以此切片宣稱一般持有物完整可玩。
