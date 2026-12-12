# 普通持有物直接出售：原版來源候選 A13.45

固定原版：master f74e077780ed96f9b271f66e5afe63037c7c7403。
- basic.cgi L5、L7：購入後 60 秒、成交上限 100000000。
- basic.cgi::item L2214–2222、2241–2244、2323–2337：日制過期清除；顯示出售價為剩餘耐久乘單價，正常選擇器不提供零耐久、冷卻中的物品或未達購入等待時間的出售。
- basic.cgi::item_do L2395–2415、2586–2625：以品名及類別掃描、排除未寄送禮品「ギフト」，先購入等待，再算剩餘耐久（整秒／整日）、物品間隔嚴格 > now 拒絕；成功整列移除、現金增加、單筆上限；同行掃描清除符合條件的耗盡列。
- town_lib.pl::syouhin_sprit L332：f31 tanka 才是售價單價；f17 syo_nedan、Web resale_source_price 都不是此公式的替代來源。

本批純規則與直接 Perl 片段差分，不是正式可玩功能。原版 item_do 強制 POST 在過期日制時可能得負額、零耐久可得零；原版正常 item 畫面不提供該選項。保留來源差分，不將強制 POST 行為變成新 Web 可玩規則。品名／類別首符合列與 Web 明確 sourceLine/itemId 的差異仍須釐清。沒有新增 HTTP、UI、現金修改、SQLite 表或清除流程。

現行 G 累積 10c7c0e6a8d29de47515e2035eb2b11c321401af 僅 /api/inventory/coupon/sell 已接普通持有物頁的實體券專案出售（零元，gift-shop.mjs）；不是一般持有物出售。回收及闇市有各自獨立契約，不可替代。

後續：實際合法 Web 來源、f31、當前剩餘耐久、日制及全域冷卻與 UI／直接 POST 契約；身份／資料所有權、交易內稅基、回執與 sourceLine 重用、已耗盡列清掃、健康保險等獨立權威；真 HTTP/SQLite/Chrome/故障／重啟測試。保留實體券既有專用安全邊界。此批不宣稱 IT 功能移植完成或真人驗收。

## A13.47 ordered selection
The raw source accepts name+category, not a specific row. Matching zero durability is skipped only when its cooldown end is strictly before now; purchase wait leaves the consumed flag unset so later matching rows may succeed; hard cooldown aborts; one row at most is sold. Added an ordered resolver and direct extracted Perl scan differential. Normal item view independently hides expired days, uses same-name cooldown (nijyu_ok option and received gift exception), meal and snack gates; source L2195–2209,2250–2301,2323–2337. Non-button mode has a global sell selector, so do not claim every UI mode hides the purchase-wait option; item_do itself always enforces wait. No public HTTP or transaction yet. Before exposing, verify Web row ordering, item ID contract, safety exclusions, receipt and side effects. The A13.45 source-only caveat remains.

## A13.60 frozen form gate (source slice, not HTTP)
V109/V111 independent original run 47378509011/job 145199962159, workflow 6c616d4b/tree ac6dffd9, target e75e773d/tree 97f9ec96: 3/3. Full item intact; item_do disposable one-backslash syntax adaptation only (original compile red preserved). Same-name other-category cooling blocks both forms while raw B POST sells 36. Raw zero-durability equal boundary may remove for zero. The new projectFrozenDirectSaleForms projects only the frozen configuration (nijyu_ok=no, botangata=yes, oyatu_kisei=no); explicit complete classified rows and meal deadline in seconds, no source-line sorting or cash/receipt mutation. Differential uses complete frozen item and real disposable mono file. No public endpoint, identity cleanup or sale wiring yet; required CI pending until verified. The prior distinction for non-button alternative configuration remains documented, but is not enabled here.


## A13.98 explicit item-view preparation
Frozen basic.cgi L2120–2151, L2214–2222, L2366–2371: original item view classifies/sorts, omits expired rows, then writes mono.cgi. New prepareOrdinaryInventorySaleForms composes the existing source-reviewed writeback and both sale projections in one savepoint; no second item authority, no new sort or price formula. Explicit actor/clock only, no passive GET cleanup, no sale or money change. Unknown origins/lifecycle or failed projection roll back the entire preparation. New controlled real SQLite retail purchase plus duplicate fixture covers equality-second zero target, subsequent explicit cleanup, fault rollback, preserved other owner/history and restart. Not a public HTTP/UI action: integrate into the single inventory/open contract after #354 is formally delivered; no duplicate route. Source helper and test candidate only, Actions pending, not natural duplicate acquisition or human acceptance.

## A13.99 shared inventory/open candidate
Formal #354 5fff3e3452b878216cff779c16a860696abc6af9: retain the only POST inventory/open, strict empty body and existing session/Origin/bath guard, exact {removed} response and no stale state adoption. Compose formal coupon cleanup with the existing reviewed ordinary item-view writeback in one savepoint; ordinary unknown/null preserves its rows and does not disable independent coupon cleanup; actual SQL failure rolls both writes back. Sale GET projections remain read-only; no extra sale or cash changes. Add actual two-account HTTP with process-controlled clock, real retail service purchase and controlled duplicate, exact-second retained row, next-second explicit cleanup, receipt/identity preservation, rollback, restart, unknown-origin refusal for sale. Not natural duplicate acquisition or human acceptance. UI sale controls and full source closure remain pending. CI pending.

## A13.100 ordinary sale UI candidate
Original item page button-mode sale (basic.cgi L2323–2337) and item_do L2395–2415/2586–2625. Added owner-side ordinary sale controls inside inventory, explicit refresh via the single inventory/open then two read-only projections, no passive fetch/write. Server supplies prices and identities; regular and V113 dual-target confirmations are distinct, confirmed zero target identifies both rows. Lost response retries same route/body/request ID within current browser session, account/suspended/stale state guards prevent adopting another account response. Pending retry memory is in-page only (reload recovery not implemented); normal UI does not fabricate offers. Controller and wiring tests added, actual Chrome player UI test not yet added or run. Existing coupon ledger gesture retained. Candidate only, full source closure pending.
