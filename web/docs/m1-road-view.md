# M1 公路交通顯示

固定正式 c18f56e8df68f3c8998c1ba7733500026e34424b / d462bbd51f94066499ff3c1e084d6fa4532ed47e。原 renderRoadTravel 搬移；唯一函式本體差異為點擊當下透過 getState() 取得即時角色城鎮（保留原全域 live read）。原倒數、busy、API、pending、RNG及交易留原位置。逆向還原 app 全文一致。原靜態斷言改查實際模組，原真 Chrome 券獎車流程追加旅途中選單/出發禁用檢查。原真 HTTP/來源/重送/重啟及 SQLite 測試保留。CI 待核證；受控非真人。回滾為不合併。

首版 PR 46467851290/job142021337667 原始 991/992，唯一 TAP387 為靜態優惠券來源斷言仍查 app.js。修正僅將原正規表示式改查 road-travel-view.js；runtime 不變，保留全部原斷言，修正版 CI 待核。
