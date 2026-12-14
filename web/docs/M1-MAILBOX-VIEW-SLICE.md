# M1 信箱顯示切片

正式基線 c18f56e8df68f3c8998c1ba7733500026e34424b / d462bbd51f94066499ff3c1e084d6fa4532ed47e。獨立 Draft，僅搬 renderMailbox，逆向移除 getter 與縮排後逐字一致。原 app submitPrivateMail/deleteMailboxMessage/pendingMailAction、API、原版 command.pl::mail_do、private-mail.mjs、gift-shop.mjs、SQLite、原 50 封限制、所有權、純文字、安全及原資料結構不變。原 home-ui/event-gift/i18n-visible 靜態斷言改讀實際模組，負向注入斷言保留並擴充。新真 Chrome 多人合法建角、真 UI 送信與刪除、HTML 字面文字、三視埠、重載、跨帳號副本隔離。原禮品郵件及交易測試保留。受控非真人，雙 CI 待核。

A #165 b64f8217 app hunks 未修改信箱區；共同 import/browser 測試可能文字重疊，未整合。其他 M 候選不混入；回滾不合併或經授權 revert。
