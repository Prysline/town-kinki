# V101 — V97/V98 historical raw verification

2026-12-04 (UTC+8). Evidence only; no runtime, default test or workflow change. V97/V98 isolation branches remain permanently DO NOT MERGE. These are exact historical targets, not current-formal acceptance. V97 raw results were verified in V99/V100; V101 newly retrieved V98's five remaining raw logs. All negative results remain visible.

## V97 (17 jobs, 8 success / 9 failure)

[Run 47193494922](https://github.com/Prysline/town-kinki/actions/runs/47193494922), workflow `83cfce3b16dae442a8b6b64062034b15bc2210a5`, tree `6a0b86ab25f806dd630d72f2d9acfecbbebd2d89`. [V100 complete raw audit](https://github.com/Prysline/town-kinki/pull/154#issuecomment-7391872179). Node 22.23.5; Chrome 158.0.8127.36/.88. No cancellation, skip or todo.

| Actual target / tree | V48 Chrome job/pass | V51 original job/pass | V51 fixture-only job/pass | V56 original job/pass |
|---|---|---|---|---|
| 5553cc6008ab304fdd83d340f86e1fcefaf4b21f / 2af0c632e851a76476c2d398fbfa5d1d061cea82 | 144565101131 0/1 | 144565101036 3/5 | 144565101127 2/5 | 144565100943 5/5 |
| 8ff304a579a529c013f642eca3dec5f9fa716766 / 3a2e023d06d15b42dbc029e3492c6bc481b8f845 | 144565100939 1/1 | 144565100925 4/5 | 144565101288 5/5 | 144565101055 3/5 |
| 10c7c0e6a8d29de47515e2035eb2b11c321401af / 3a2e023d06d15b42dbc029e3492c6bc481b8f845 | 144565100787 1/1 | 144565101039 4/5 | 144565100777 5/5 | 144565100940 3/5 |
| dd2c44e1e4381d99a65225df23c3dee16b89273e / 80c892aa3a11cccacf76ca1c0dcba8c2551221e6 | 144565101144 1/1 | 144565101161 4/5 | 144565100923 5/5 | 144565101029 3/5 |

- Old formal V48: HTTP 200, town2, 500 once, history1, pending null, but destination/vehicle controls remain disabled. Candidate success does not close the formal defect.
- Old formal V51 original: bicycle expected tairyoku3/speed5/wanryoku4/kyakuryoku5; actual tairyoku3/speed5. Gift durability expected 5, actual 4 (source1000001). Old formal adapted additionally fails walk queue exhaustion; not a fix. A/G/M21 original walk HTTP400 vs200 with unexpected RNG bound10; adapted 5/5 remains separate.
- V56 original A/G/M21 lost-only unexpected bound4 and bus-held-roller bound10; ZERO/ACCIDENT_ONLY/SAME_REROUTE pass. Original 3/5 retained. V100 source-based fixture-only candidate independently queued; no claim of success.
- Mailbox job 144565100254: actual a9ef23a64401e0a38ea4c216641f673e9371e39d/f21f57cdfc1e6953c3e41092dcee5d1bb3db7c48 and 5553cc60/2af0c632 each 1/1; ten nodes, DOM/schema/rows equal, 1440/768/375. Controlled browser, not human.

## V98 (6 jobs, 5 success / 1 failure)

[Run 47194773366](https://github.com/Prysline/town-kinki/actions/runs/47194773366), workflow `b088634f93707b44a53fbb4708570a6502e2ba08`, tree `c207aae0c638b6e54484ef571bcf5a031d9009f8`. Actual targets: old formal `5553cc6008ab304fdd83d340f86e1fcefaf4b21f` / `2af0c632e851a76476c2d398fbfa5d1d061cea82`; A13.47 `9914f076488e5c23a9816a7387af2b306d538c3c` / `871544ae27c7e60a6280689297e0b90c768a7308`. Actual independent SHA/tree outputs and V98_EXACT_ORIGINAL marker checked; Node 22.23.5, Chrome .36/.88; no cancel/skip/todo. V100 verified formal V03, V101 retrieved the other five raw logs.

| Target / original scenario | Raw job | TAP | Original blob |
|---|---|---|---|
| formal V03 | 144569713053 | 0/1 | e2b88b808db23362a654a9867037e73f26bbb6c7 |
| formal V57 | 144569713384 | 2/2 | 0fe8dcec8455b1cdd202a5d7d06467501e84c9f9 |
| A13.47 V31 | 144569713498 | 1/1 | ce1e7a7e0f9b645576f6e832a6267d9c93a17c3c |
| A13.47 V03 | 144569713518 | 1/1 | e2b88b808db23362a654a9867037e73f26bbb6c7 |
| A13.47 V66 | 144569713583 | 1/1 | 8519fd27d6d16bc386ce1a738a34093c4a2a1692 |
| A13.47 V57 | 144569713694 | 2/2 | 0fe8dcec8455b1cdd202a5d7d06467501e84c9f9 |

- V03: V-TR-BK-01 remains open on formal. Old formal assessment_base 3000000, tax 0 vs 30000, bank 1005000 vs 975000; A13.47 tax paid 30000, bank 975000, training cost 16000, after base 2959000. Candidate success is not formal closure.
- V31: ten V31_NODE records, actual Chrome plain mailbox send/receive, text safety, replay, reload, cross-owner rejection, per-owner deletion. Not composite attachment or entire family acceptance.
- V66: event30 earned5 = redeemed1 + sold3 + remaining1; familyGift1/generalGift3, actualHTTP, noCouponInjection/noInventoryInjection, replay/restart; controlledLove/EventRng/Clock, human=false. Not natural coupon event.
- V57 natural RNG, controlled shelf/money, human=false, notProbabilityProof=true. Distinct fixed-clock vs real-clock samples:
  - formal fixed 40: ordinary29/accidentOnly5/lostOnly6/both0/fromFourth0, missing both.
  - formal real 3: ordinary0/accidentOnly1/lostOnly2/both0/fromFourth0, missing ordinary/both.
  - A13.47 fixed 40: ordinary37/accidentOnly0/lostOnly3/both0/fromFourth0, missing accidentOnly/both.
  - A13.47 real 3: ordinary2/accidentOnly0/lostOnly1/both0/fromFourth0, missing accidentOnly/both.
  - 86 trips total (6 real-clock), missing natural events are pending evidence, not confirmed defects or probability proof.

V99/V100 newer isolated runs remain distinct; no claim that latest formal f69f16fa reproduced or fixed old road/tax defects. Human and long-run acceptance still open.
