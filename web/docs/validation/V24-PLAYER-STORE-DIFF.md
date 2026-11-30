# V24 residential store independent before/after Chrome differential
Baseline c18f56e8df68f3c8998c1ba7733500026e34424b / d462bbd51f94066499ff3c1e084d6fa4532ed47e; M #180 47399ee6094367ba6805fc612a94dd571e35a42d / 0c95abe8f12cae79f9ed58e30bade665c9eecfc0; original M full push/PR 993/993. Preserve M real browser scenario assertions; add seven DOM/control and SQLite schema/row snapshots before and after module extraction, same fixed server time and RNG, owner pricing, visitor purchase, receipt, three viewports, reload. Exclude only random request_id columns from row comparison; actual transaction assertions retained. Original test has fixture reload to establish logged-in UI and final explicit reload; not a workaround. No runtime edits. Controlled, not human. CI pending; never merge.

First special run46400965294/job141787016592: baseline Chrome scenario 1/1 passed, runner JSON decode failed due TAP escaping backslashes (no candidate run/comparison yet). Encode snapshot as base64 UTF-8 before TAP transport; decode full original data, keep every deepEqual and all gameplay assertions. Historical failure preserved.

## 補強測試亂數控制
原始 job 141788422508：雙版本各自 Chrome 1/1，但 owner initial 抽到不同 DVD、價格與問屋貨架，deepEqual 失敗。
只在隔離測試子行程 preload 以固定 seed 控制 crypto.randomInt，syncBuiltinESMExports 同步具名匯入；不替換 randomBytes 或 UUID，不改 runtime／任何商品規則／斷言。原始差分仍全量 deepEqual，這是受控而非自然 RNG 證據。
