# V26 vending independent Chrome differential
Baseline c18f56e8df68f3c8998c1ba7733500026e34424b / d462bbd51f94066499ff3c1e084d6fa4532ed47e. M candidate 17c61e431f166912dd95c2911490ab1145288231 / fd94d655767e37c92320ae5843c2299c9a888c05. Reuse actual M browser scenario with all gameplay assertions and add 7 full relevant DOM/control and SQLite schema/rows snapshots before/after; fix known false-positive create wait by requiring visible element/form/document, fixed server clock/RNG, exclude only random request_id from row comparison. Fixture reloading follows original M scenario, not retry to hide issues. No runtime change; CI pending; controlled, not human. Never merge.

## 補強測試亂數控制
相同原版貨架使用 node:crypto.randomInt；避免跨版本抽樣不同造成無效差分。舊 commit 與 CI 保留。
只在隔離測試子行程 preload 以固定 seed 控制 crypto.randomInt，syncBuiltinESMExports 同步具名匯入；不替換 randomBytes 或 UUID，不改 runtime／任何商品規則／斷言。原始差分仍全量 deepEqual，這是受控而非自然 RNG 證據。
