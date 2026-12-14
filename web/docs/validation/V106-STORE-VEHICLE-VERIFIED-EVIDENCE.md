# V106 — post-#180 raw regression, player-store and dual eligible vehicle evidence
2026-12-04 UTC+8. Evidence only; no runtime/default tests/workflow change. All isolation branches permanently DO NOT MERGE. Controlled tests are not natural or human acceptance. Historical failures retained. See [V105 full handoff](https://github.com/Prysline/town-kinki/pull/154#issuecomment-7409229648).

## Full regression (original raw logs)
Formal after #180 f2950545f19a965883fed5a8e78fc4132e241ed0 / f956cdf0a693dbeac7fe6ed4ea9abb414a4e784e. #1 synthetic 18782cb9725b048d2d84536a371711e8fbe67bc2. Each actual checkout checked.
| Subject | Run / job | Actual | TAP |
|---|---|---|---|
| formal push |47317662573/144988719111|f2950545f19a965883fed5a8e78fc4132e241ed0|1020/1020|
| #1 PR |47317670197/144988742281|18782cb9725b048d2d84536a371711e8fbe67bc2|1020/1020|
| #283 push |47317803789/144989200125|710ecc9154788400ece596d9885ba39c98adf198|1020/1020|
| #283 PR |47317811229/144989225896|a5dcff361f61ac6b07c2ab1f0d519735092865db|1020/1020|
| #284 old push |47317828153/144989284717|49bd89d630c91f5cb832b7b43f5410e3ba1694cf|1020/1020|
| #284 old PR |47317832473/144989299231|eb8bdd8abe421b3cc0876abe50f463413dc4f246|1020/1020|
| #285 old push |47318231015/144990678479|1f97f63148e2f30e105d264343f1c15520411a48|1019/1020|
| #285 old PR |47318243184/144990720604|d0762448ae9eee619779fa6eacb614046b61eeaa|1020/1020|
All 1020 unique ordered TAP names FNV32 a54a4b07; zero cancel/skip/todo. Successful seven jobs ran server/app syntax checks. #285 push test126 browser-viewport-smoke.test.mjs:281 true !== false; actual same-base evidence-only change, not classified as pure environment. Prior #221 and #282 red retained.
#283 merged normally with expected head, formal 1b54339052f0cca82a3518df5cb4b022fcf1b4b5 / 929a2a6f1508edb424b9af9f566d0eec13d67226, parents f2950545/710ecc91. #1 remains Draft, synthetic 8cc0732df2810fc9cc371619ffd990ef4bae79e6 same tree, frozen master/formal parents. #284/#285 separately non-force synced original blobs; old green cannot authorize latest-base merge. Post-#283 formal push47347809154/job145091996426 and new #284 push47347872142/job145092213348 (actual 2b46ca1c5ef95fae853899819d3e0caf070f906c) both raw 1020/1020, same name fingerprint and zero four nonpass; other current jobs separate.

## Actual player-store cashback renewal
[47318428311](https://github.com/Prysline/town-kinki/actions/runs/47318428311), workflow 1d012548888fe66cb60388e1cc6212e1a32402d9 / 6096bc3c44c82fcae427eaf1d48072cccaf0e1b6, target e2ae2f4d1d3e2558de3e52af053a355e78917c2d / 5bd97d2bd4bd54307473d65395a3cc4523f038bc. Actual pins printed. V script cd0d76737f7b5f0aa0ee8f53e8ff1eda3769998d.
- V job144991353927 2/2, FNV32 14b9e952. Day old15 elapsed3 added10 paid4202 cashback420 => durability22/f31 171. Count old9 after actual use added5 paid401 cashback40 => durability14/f31 25. Both match actual frozen Perl cashback/renewal segment; sourceLine5000000. 33 fields, stable row, buyer cash/seller bank/third-party assets, shelf, receipts, ledger, reopen, replay, conflict and limit rollback asserted. Controlled clock/stock/building, not HTTP/process restart/human.
- A original job144991353235 35/35, FNV32 eb791d49; separate from independent oracle. Both zero four nonpass.

## Actual two legally acquired non-gift same-name vehicles — confirmed bounded source difference
[47318980212](https://github.com/Prysline/town-kinki/actions/runs/47318980212), workflow 0f109d9d116707d997ae5cb08d08224157b26065 / c41f56d07390e331d54fe79bd86e8c131686c5f8, A target 802e8c3f099512751793fe76824f877a81d2e805 / 90de7aa51452d702e551a96fe8d461ead84701e8. Actual pins printed. V script e0a574ff1c53e11454f3bdd98fc6f487c8989d74. V job144993237922 2/2, FNV32 657e1141; A original job144993238502 36/36, FNV32 b631c221. Zero four nonpass.
| Actual acquisition order | source lines | original before -> after | Web explicit second / debited |
|---|---|---|---|
| treasure then coupon |3000000,6000000|[7,7] -> [6,7]|6000000; [7,6]|
| coupon then treasure |6000000,6000001|[7,7] -> [6,7]|6000001; [7,6]|
Both raw markers sourceDifference=true. Actual openTreasure/redeemEventCoupon; controlled RNG/initial coupon balance, non-gift Porsche categories 金の箱 and クーポン交換品:25. Original append order reconstructed from source then actual Perl accident file scan, lock stub; not full original acquisition CGI, not complete all-source writeback order. Web real road adapter usage overlay, SQLite reopen, replay/conflict and arrival checks. Green means reproduced both specified outcomes, not source equivalence. No HTTP/human/natural claim. Ordinary sale ordering distinct.
A notified #165 comment7413490551 and #279 comment7413491473; M notified #155 comment7413492324. Formal V03/V48/V51 remain open. No product change, no closure by evidence merge.
