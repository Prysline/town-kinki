# V129–V131 bank, clock and controlled lock evidence

Evidence-only historical record. The document base is #318; results below are pinned to their actual earlier targets, not claims of #318 verification. No product, tests or active workflow changes; isolated branches remain DO NOT MERGE. Human, natural long-run, successful term deposit/cancel, and server process restart remain separate.

## Formal common regression

| Merge | Exact formal commit / tree | Push run/job/raw | PR run/job/raw | Result |
|---|---|---|---|---|
| #307 | 224d5323f3e5c57ac3d1af305c05177268e5b40f / dd67ad4a218046e0ac438029e89a4447a6434f67 | 47787814206/146522310906/6871 | 47787824952/146522346108/6886 | both 1058/1058 |
| #310 | 85ef8091353bf60c4ab2f46bac951c11a1df8483 / 2c394b60ed980f2c3f743e64108103853dc16d28 | 47789031385/146526363237/6890 | 47789040354/146526394884/6906 | both 1061/1061 |
| #311 | 9db8c6b25310a779e4832bb874ac036b208e9c3c / b7b29e2c20af93947baa6ec49a87e35a3d028ee2 | 47863812366/146784656216/6904 | 47863829075/146784716036/6920 | both 1063/1063 |
| #313 | 86ca386cc1a8c23effae23b2a292262f16abe1c8 / 41ae149312ad04dd7902c9a14e8295c979bdbbc2 | 47865047981/146789020013/6924 | 47865065541/146789077061/6940 | both 1066/1066 |
| #314 | f49998140dafda41908b53e2984ff33cf2a767c8 / 07364c712123b70cd44b201f30d56d37b587fcf2 | 47867947849/146799269091/6930 | 47867966947/146799339097/6948 | 1066/1067 fail1 / 1067/1067 |
| #316 | 91d0e27c7f1375e455568733f559308f5768d6a2 / d80e1c00b986341d5d7b48f833bdc8043d3f7fff | 47881952999/146848756137/6950 | 47881969625/146848820461/6967 | both 1070/1070 |

Raw URLs: https://github.com/Prysline/town-kinki/actions/runs/{run}/job/{job}. PR actual synth respectively 40b72dc22a4d8662c2eca6db542e6d167e8c8715, 62fddf5b682f283ee02e4db01f9895a97587ff6c, 4d7118da1241769b67a21a79978d9086b7be799b, 3ecbed2f027e1ecc2bcec30c16152ee4f642da40, 9a60b75406e6ae8698b86a6cd965ca41d15bbab4, 9e9f18acb7f7ea3b569601036a5d74ead2c72c13; same tree, parents master/formal. Full ordered names compared; successive additions 3/2/3/1/3. Green pairs four non-pass zero and both syntax checks. #314 failed Push skipped subsequent syntax; historical red preserved. #310 market 64-line body, #311 seven functions, #313 route 11 lines and server six reverse hunks, #316 original 99 bank presentation lines (apart from indentation and three getState bindings) and three reverse app hunks verified against exact predecessor. #316 feedback guard retained; module blob2184d8bea8d3394218a6a6698d5a0dbe3cf584f4. New M59 tests are controlled DOM substitutes. Independent market HTTP differential still open.

## Original real Chrome replay

V119 script blob 2eda3c216776407924b9ff5f87fb88f77a6b25ec unchanged. V129 #311 run47864400814/job146786711901 raw356 1/1. V130 #314 isolation4cffdc1482646744412f40de09931753ca0ae9f3/tree67ab1b616ff1ff276e2a85c3d01b4b69ec4add4d, run47868170682 jobs146800060029 (1/1) and146800060747 (2/2), raw356 each. V131 #316 isolationccc1f64c4eed652f4e0e5c5de27fb085c29df5ec/tree12634e96788058760438eee697754cebafe3a4e8, workflow4cc2efde715fcac43e68e464a694aece03ca5ca7, run47882510455 jobs146850731179 (1/1),146850731637 (2/2), raw359 each. Exact checkout/pins, four non-pass zero.

Original V119: each account one login POST200 and return POST200, wrong password refused, four sessions revoked and four old session bank401, deposits11/22, separate assets and ledger. Alpha down/change/up top570.671875 and prior feedback retained; click shifts to629.671875; beta stable629.671875. Trusted events, runtime empty, no DB injection. Six historical mobile reds preserved.

Original U1/U5b.3 test blob6bc7caaa73bd0df43f8f8259aacc1ad01089432a, after variant, no before retry path. Prior true bank red https://github.com/Prysline/town-kinki/pull/314#issuecomment-7477341331 (59.75px shift during gesture, no first POST). V130/V131 both 375px down/change/up top384.015625, scroll2945, prior feedback retained; click shifts to324.265625 but original click target retained; one trusted submit, one term400. Deposit10000, transfer111 -> 9889/111, self transfer400, term insufficient400 unchanged assets, loan10000/12 periods, payoff10500 -> 9389, ledger and both page reloads. U1 both modes/three widths/five phases/actual fast forward/keyboard focus passed. No screenshots captured here. Historical gesture defect has exact formal independent positive resolution, retained on #316. Not human, no successful term deposit/cancel, process restart or long-run claim.

## TAP147 causal experiment (not historical root closure)

M52 raw6836 run47531649057/job145709953911 1050/1051 and #314 Push above both TAP147 L2130:73 ERR_SQLITE_ERROR database is locked. Original test blob5ee039a6cc1ad27c0059f1695dd0425f92268edd, server ac8613fcd1cd9bb4a899102ceb5fb26b3eb9a65e. After owner creation test separately opens DB, direct fixture UPDATE bank=100000000 with no busy_timeout. Historical actual lock owner unknown.

Isolated validation/v131-tap147-lock-20261208 commit79dbc5bc86a1097adfd2bcddb92ba608fee43b01/treec6e07dffc9237d30ae6a67da0d484ea671370630, parent original failing #314; workflow4238e10bf562bab5b4f3fd6c1e7989da19f2e3d5, preloadc264c5dc139c7c0a0b27440ae1f9c1cd96ad907a, driver22b50ac42e34c1f58fd5221ceed92cc323729476. Run47882303404/job146850002837 raw404, diagnostic success; original source unchanged, temporary derived test deleted, clean target.
- Observe: targeted original test with transaction instrumentation, no forced timing, fixture changes1 and 1/1. Instrumentation may perturb schedule, not an uninstrumented full suite.
- Zero: concurrent authenticated GET state -> settleBankInterest banking.mjs:254 -> snapshot-resident-settlement:4 -> server:273/516 takes real BEGIN IMMEDIATE. Server pid2520 acquired218260298923 ns; fixture pid2504 entered218269860004, failed218270168499, server COMMIT218971192678. Expected failure 0/1, downstream not reached.
- Wait: same controlled overlap; only fixture connection PRAGMA busy_timeout=5000. Server pid2742 acquired225320777456, fixture pid2726 entered225329653179, COMMIT226033890548, fixture success226062449244 changes1, ~732.796ms. All original downstream transaction/receipt/viewport assertions 1/1. No retry or product changes. Demonstrates a causal mechanism and bounded wait under controlled overlap, not historical lock-owner proof. M shared test owner notified; no production wait, swallowed errors or altered assertions. #316 green does not erase red.

## Recovery sources

- [V129 full](https://github.com/Prysline/town-kinki/pull/154#issuecomment-7488436538)
- [V130 full](https://github.com/Prysline/town-kinki/pull/154#issuecomment-7488973460)
- [V131 exact diagnostic](https://github.com/Prysline/town-kinki/pull/154#issuecomment-7490832152)
- [V131 raw diagnosis](https://github.com/Prysline/town-kinki/pull/154#issuecomment-7490871533)
- [M shared test notification](https://github.com/Prysline/town-kinki/pull/155#issuecomment-7490898296)
- [M59 replay notification](https://github.com/Prysline/town-kinki/pull/316#issuecomment-7490926605)

Original historical red records and #154 recovery matrix remain. DB01–03 private legacy import excluded; DB04/05 new persistence and legitimate original cross-system solo/multi, natural RNG, low-probability, human and long-run remain separate.
