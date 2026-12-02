# M1 食堂菜單顯示切片

正式基線 c18f56e8df68f3c8998c1ba7733500026e34424b / d462bbd51f94066499ff3c1e084d6fa4532ed47e。僅將 renderDining 尾端的菜單狀態、雙菜單、庫存、按鈕及原 action 回呼搬至 dining-view.js；逆向移除外層 getter／縮排後與原區段逐字一致。保留 renderDining 內醫院、健康、優惠券、事件、蟑螂倒數及原呼叫順序，原 change listener 仍呼叫 renderDining。原 dining.mjs、dining-stock.mjs、mutateCharacter、snapshot、副作用、時間、菜單RNG、價格、能力、冷卻及資料庫不改。原 home-ui 四斷言改讀模組並加接線；新增受控真 Chrome 雙菜單、合法用餐、扣款/體重/庫存、冷卻、三視埠與重載。雙CI待核，非真人。

A #165 app hunks 未修改食堂區；共同 import/browser 測試可能文字重疊，未整合；不合併或經授權 revert。
