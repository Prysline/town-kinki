# V134 — independent M62 training/jobs and bank term restart evidence

Scope: faithful migration verification, not balancing or full human acceptance. Exact historical commits; original tests unchanged. Independent controlled HTTP/SQLite and actual automated Chrome are distinct from natural human play.

## M62 exact before/after
- Before #317: cd1a64d40edaab6526c7b9dcf017da99c90f482a / f877aea64488b6e849fc624adbdd8be6cf038bd9.
- After #323: 4bec58b655ba80d74ea3acc963dde026c2420ed0 / df349fe7aaa162b7d318adfb3fbe075dd6da5d82.
- Server before ae87323615d72b23bed7d457a08b6f9e01aef7f9, after ad2c2e2e2d6db9ffcaa6f25658525dc5a6a291a7, projection aa194614a3fb059134432be888532fe9d5b8999e. Seven original expressions equal; reverse extraction restores full original server text (V133).
- Permanent DO NOT MERGE isolation ed6278fdfe90e36b25555603ac127ee626564458 / c447917734eb6dd083d2814f93a5007383ef203b. [Run 48116703005](https://github.com/Prysline/town-kinki/actions/runs/48116703005).
- Original server test blob 107986679e074f932c4b840e5cf0e649d6c86185: [before 18/18](https://github.com/Prysline/town-kinki/actions/runs/48116703005/job/147655949091), [after 18/18](https://github.com/Prysline/town-kinki/actions/runs/48116703005/job/147655948458), raw 483 lines each. Work, salary destination, training, credit ownership and rejection, cooldowns, health, rollback, restart, two accounts, Monday settlement.
- Original browser blob 5ee039a6cc1ad27c0059f1695dd0425f92268edd: [before 4/4](https://github.com/Prysline/town-kinki/actions/runs/48116703005/job/147655949067), [after 4/4](https://github.com/Prysline/town-kinki/actions/runs/48116703005/job/147655948943), raw 401 each. Actual Chrome 1440/768/375, 150 jobs/search/filter/expand/hire legacy-32/bank salary, three separate training payment selections, expired card rejected, gym and item use/restart.
- Original archived V03 cash training tax blob e2b88b808db23362a654a9867037e73f26bbb6c7: [before 1/1](https://github.com/Prysline/town-kinki/actions/runs/48116703005/job/147655948859), [after 1/1](https://github.com/Prysline/town-kinki/actions/runs/48116703005/job/147655949204), raw 381 each. Fixed Sunday/Monday clock and controlled funds, prior tax base 3000000, tax 30000, lesson 16000, bank 975000, next base 2959000 on both sides. Original Monday work rejection also retained settlement/tax 30000 and bank 975000.
- Each side 23/23, matching original test order per pair; 46 executions, fail/cancelled/skipped/todo zero. This covers the named M62 difference, not an entire natural career.
- Formal #323 post-merge [push 1079/1079](https://github.com/Prysline/town-kinki/actions/runs/47980922401/job/147189756933) and [PR 1079/1079](https://github.com/Prysline/town-kinki/actions/runs/47980930882/job/147189785170); actual checkout, original 1076 ordered tests + three, four zero counts and both syntax checks.

## Bank successful term deposit/cancel and real process restart
- Exact #326 b2aa549a8af552d9369ab85f41b8e438d7daf2bc / 66010d44b57d5c503a7fa259bbe3994f2fb90423.
- Permanent DO NOT MERGE isolation f126ca0272670adb40be2dfe69b74981791ff004 / dc98d9a595541a1bf36032da28a968748257b611; supplement blob 900f013af27d5f71b759ace0d3b2aaf8d77c1dd6. [Solo raw 373](https://github.com/Prysline/town-kinki/actions/runs/48116926545/job/147656759577), [multi raw 373](https://github.com/Prysline/town-kinki/actions/runs/48116926545/job/147656759152).
- Original term tests 1/1 per mode (same server test blob); supplemental real HTTP/SQLite 1/1 per mode. Four executions, four zero nonpass counts. Controlled funds written while server stopped; fixed clock; actual server processes.
- Both modes: cash 5000000, ordinary 1000000, term 0; deposit 2000000 → cash 3000000, term 2000000; process restart preserves exact balance and ledger; partial cancel rejected; full cancel → cash 5000000, term 0; second process restart preserves exact state; duplicate cancel rejected. Ordinary stays 1000000. Exactly one deposit and one cancellation ledger row. Multi other account unchanged, unauthenticated request denied. SQLite foreign_key_check empty, integrity_check ok.
- This is controlled successful HTTP/SQLite and restart evidence, not natural funds accumulation or successful browser term deposit, not human acceptance. U #319 complementary, not replaced.
- Formal #326 post-merge [push 1079/1079](https://github.com/Prysline/town-kinki/actions/runs/48116523099/job/147655316604), [PR 1079/1079](https://github.com/Prysline/town-kinki/actions/runs/48116542320/job/147655376858), same ordered names as #323, actual checkout and four zero counts, both syntax checks.

## Recovery and boundaries
[V134 full record](https://github.com/Prysline/town-kinki/pull/154#issuecomment-7525100467). [M62 notification](https://github.com/Prysline/town-kinki/pull/155#issuecomment-7524984558). [U bank notification](https://github.com/Prysline/town-kinki/pull/319#issuecomment-7525023699).
Historical TAP137/TAP147 and other original red evidence remain; no replacement by later greens. No product, tests, workflow activation or deployment in this evidence document. Existing #322/#326 evidence retained, no duplicate merge of permanent isolation.
