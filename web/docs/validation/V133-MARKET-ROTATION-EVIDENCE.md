# V133 — M54 independent market rotation evidence

2026-12-08. V evidence only. No product, test or workflow change in this formal candidate. Historical validation branches are permanently DO NOT MERGE. Controlled tests, real HTTP/SQLite/Chrome, and human acceptance are separate.

## Original fixed pair

- Before #307: 224d5323f3e5c57ac3d1af305c05177268e5b40f / dd67ad4a218046e0ac438029e89a4447a6434f67.
- After #310: 85ef8091353bf60c4ab2f46bac951c11a1df8483 / 2c394b60ed980f2c3f743e64108103853dc16d28; market module blob 92660e4fb9c45458f6e39114508f4b6f137cdada.
- Dining third #311: 9db8c6b25310a779e4832bb874ac036b208e9c3c / b7b29e2c20af93947baa6ec49a87e35a3d028ee2.
- V132 isolation 35d7eacf456cd0af8f00810416dadb71bc76e2ce / 779d854faa9cba2ac1b7b2bf14a79313e92d7125; workflow 7011cfc45c0b99ff87fe7089663b95c1c8ce62fd; retail adapter 2b12c3e992c96cb7fd0f9e6f3f5bff8ef40198d2. [V132 full exact historical pins](https://github.com/Prysline/town-kinki/pull/154#issuecomment-7503498867).

| Original scenario | Raw result |
|---|---|
| Dining | [437 lines](https://github.com/Prysline/town-kinki/actions/runs/47970627434/job/147155499762), three paths each 1/1, nine equal nodes |
| Retail | [411 lines](https://github.com/Prysline/town-kinki/actions/runs/47970627434/job/147155500071), 15 equal nodes; historical script changed only three pins |
| Fishing | [405 lines](https://github.com/Prysline/town-kinki/actions/runs/47970627434/job/147155500110), original both 1/1, HTTP/SQLite/catch/restart/rollback |
| Vending | [409 lines](https://github.com/Prysline/town-kinki/actions/runs/47970627434/job/147155500131), V133 newly read; both 1/1, seven equal nodes absent/shelf/quote two/receipt/receipt 768/receipt 375/removed; DOM/schema/inventory/transactions true |

Vending original V26 diff/scenario blobs ee25f554ee86f2181ea6b56080daac4fb0630fa1 / 450ebf3eaa39101192765b8c2478580dd2028530; four non-pass counters zero. First three raw results carried from V132 direct evidence.

## New market tests

Isolation validation/v133-market-reload-api-20261208, 0ff6e0ef9d27bdf26ab94a3590e570b28f692ef8 / 718bdead5c1ede8a7e2df8ad616b028ffd2258ae, parent #317 cd1a64d40edaab6526c7b9dcf017da99c90f482a. [Exact supplemental scenario](https://github.com/Prysline/town-kinki/blob/0ff6e0ef9d27bdf26ab94a3590e570b28f692ef8/web/scripts/v133-market-supplement.mjs) and [workflow](https://github.com/Prysline/town-kinki/blob/0ff6e0ef9d27bdf26ab94a3590e570b28f692ef8/.github/workflows/v133-market-reload-api.yml). Original server test blob 107986679e074f932c4b840e5cf0e649d6c86185 in both targets. Temporary derived test appends supplemental case only, originals run separately.

| Actual exact target | HTTP original | five market original unit files | supplemental HTTP/SQLite | raw |
|---|---:|---:|---:|---|
| #307 | 3/3 | 47/47 | 1/1 | [680 lines](https://github.com/Prysline/town-kinki/actions/runs/47980641946/job/147188837354) |
| #310 | 3/3 | 47/47 | 1/1 | [680 lines](https://github.com/Prysline/town-kinki/actions/runs/47980641946/job/147188837312) |

Each group fail/cancelled/skipped/todo zero. Original wholesale HTTP covers real map and housing shop gate, ordinary bank purchase, stock/receipt/replay/conflict, partial/full return and removal denial; original dining/vending HTTP tests unchanged. Counts [60,220,10,4,120] dining/retail/vending/bait/wholesale in both. Initial 2026-12-09 daily keys and 2026-12-09T12:00 vending. Midnight daily keys 2026-12-10 and vending unchanged; noon vending 2026-12-10T12:00 and other four unchanged. Repeated GET preserves exact SQLite rows in each period; four daily shelves refill at midnight, vending at noon. Controlled solo clock and stock depletion, real HTTP and SQLite, natural market RNG (no equality claim for separately randomized SKUs); not legal player depletion or human acceptance. M54 specified market behavior scope only.

## Separate historical red and diagnostic limits

Original [TAP137 red](https://github.com/Prysline/town-kinki/actions/runs/47970627308/job/147155499105), 1072/1073 fail1, original browser blob 5ee039a6cc1ad27c0059f1695dd0425f92268edd L196/L1213 zero-size #solo-continue before event assertions. Original readiness predicate can return true for missing element. [Observe raw 353](https://github.com/Prysline/town-kinki/actions/runs/47980641946/job/147188837348) and [guarded raw 353](https://github.com/Prysline/town-kinki/actions/runs/47980641946/job/147188836876), same original failure tree, each 1/1 four zero. Instrumented/guarded derivatives, not unmodified runs: new document interactive game/lobby hidden, button 0x0; complete game visible. Neither reproduced original zero-size click, historical cause unknown. Original event text/language/three-viewports assertions unchanged. No product or formal shared harness fix claimed. [M responsibility notification](https://github.com/Prysline/town-kinki/pull/155#issuecomment-7505037862).

TAP147 historical holder unknown; V131 controlled evidence already formal #322, not repeated. Actual A #153/#165/#279 candidate hunk adds fixture busy_timeout=5000 and UPDATE changes=1, not yet formal. No product timeout change. All earlier red and pins remain via [V131](https://github.com/Prysline/town-kinki/pull/154#issuecomment-7491065443) and V132.

## Independent subsequent formal exact results (separate scope)

- #320 d0c264c87b9ba7e30cc2a5171b38dd2f3c2640c2 / a43bb232e6075a9179941f1b3f97901c278114cf. [Push raw](https://github.com/Prysline/town-kinki/actions/runs/47970885424/job/147156374544), [#1 PR raw](https://github.com/Prysline/town-kinki/actions/runs/47970891514/job/147156396670): each 1076/1076, old1073 names same order +3, four zero and both syntax. [V133 exact API independent raw 408](https://github.com/Prysline/town-kinki/actions/runs/47980641946/job/147188837293) original V119 1/1, U1/U5b.3 2/2, BK05/dice 2/2. Actual mobile two actors, identity/ledger separation, loan and failed term deposit, lost dice response retry and restart, stock return and read-only refresh; not successful term deposit/cancel or human.
- #317 cd1a64d40edaab6526c7b9dcf017da99c90f482a / f877aea64488b6e849fc624adbdd8be6cf038bd9. [Push](https://github.com/Prysline/town-kinki/actions/runs/47973144275/job/147163949944) and [#1 PR](https://github.com/Prysline/town-kinki/actions/runs/47973149440/job/147163966667) each 1076/1076, four zero, ordered names identical, both syntax. [Independent raw 383](https://github.com/Prysline/town-kinki/actions/runs/47980641946/job/147188837189): U1/U5b.3 2/2 plus original desktop/tablet/mobile player and multiplayer shop 2/2. No new screenshots or human.
- #323 newly formal at creation of this evidence candidate; not asserted verified by the above historical runs.
