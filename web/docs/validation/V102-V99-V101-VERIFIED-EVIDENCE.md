# V102 — V99/V100/V101 exact raw evidence
2026-12-04 (UTC+8). Evidence only. All 19 original job logs retrieved: 16 success / 3 failure; no cancel/skip/todo. All actual workflow and subject SHA/tree outputs checked against pinned handoffs. Node22.23.5, Chrome158.0.8127.36/.88. Isolation branches permanently DO NOT MERGE. Controlled tests are not human acceptance. No product change.

## Subject pins
| Label | HEAD | Tree |
|---|---|---|
| F195 |5553cc6008ab304fdd83d340f86e1fcefaf4b21f|2af0c632e851a76476c2d398fbfa5d1d061cea82|
| F239 |f69f16fab8c665a5f637285581244af7f991e978|dd2c26b6f00ca80de6e5f6b1fd82af78b14300b9|
| A13.45 |8ff304a579a529c013f642eca3dec5f9fa716766|3a2e023d06d15b42dbc029e3492c6bc481b8f845|
| G |10c7c0e6a8d29de47515e2035eb2b11c321401af|3a2e023d06d15b42dbc029e3492c6bc481b8f845|
| M21 |dd2c44e1e4381d99a65225df23c3dee16b89273e|80c892aa3a11cccacf76ca1c0dcba8c2551221e6|
| A13.49 |4167e7e668547d22f9ad5862c2fb2594967611b3|8bea1f84735478cd8bb444f6900acede343ab8db|
| U1b.1 |981d816c9b6a7856c69cf8ffb579dc68afc2699a|c5840d6eebccac4f0731a9cb5c4a3da60aaeffe9|

## V99 bank/time [run 47196906126](https://github.com/Prysline/town-kinki/actions/runs/47196906126)
Workflow 8efe65240724de85dc9b9ffb4df232a4336be827 / e277017e8f9663aebaa4a5e6ea0af0d8c5065fd4. Six success, one failure.
| Job | Subject / scenario | TAP |
|---|---|---|
|144577423052|F239 V12 original onsen|1/1|
|144577423512|F239 V03 original training|0/1|
|144577423552|F195 bank before|166/166|
|144577423845|F239 bank after|167/167|
|144577423612|F239 time|5/5|
|144577423678|U1b.1 time|5/5|
|144577423734|U1b.1 U-authored Chrome original|1/1|

V12 original blob 19e080e795ffc08a7eb58c8612e1bbea5a9f95c8: same request, distinct visit IDs 1/2, tax each30000, bank each975000, fee each500, anonymous/cross-account/invalid/conflict rejected, restart/replay. V03 original blob e2b88b808db23362a654a9867037e73f26bbb6c7: prior base3000000 (Nov29), after2989000 (Nov30), tax=[], bank1005000, training16000, expected tax30000/bank975000. V-TR-BK-01 remains open at F239. Bank server.test blob 107986679e074f932c4b840e5cf0e649d6c86185 unchanged; banking.test blobs faf5ca53f0408ab8fe727cd78c926697af0880ae / 88e49502be5cb10e0a9c7c96a7135235e4b43108; all 166 unique names retained in order, only added 銀行 HTTP adapter 保留普通／定期存提款、單機拒絕及交易後回應. Time test blob 34d3160e4892047dd549c8682f386e7306f715b6 and source 102044e78cdf16ef635ab8417db66de5c9409a25; U original self-test blob 023d221b2ff3ab4e8f1b6d60bb15771947ce3769 independently executed, not V oracle; preserve other historical U failures.

## V100 road [run 47199434711](https://github.com/Prysline/town-kinki/actions/runs/47199434711)
Workflow bac247671a74ed1647c2322b8bb4bcd2d64fc431 / 9232a897ce2c90918045893b326ccfccb8f464f0. Seven success, two failure.
| Job | Subject / scenario | TAP |
|---|---|---|
|144586611432|F239 V56 original|5/5|
|144586611814|F239 V51 original|3/5|
|144586612140|F239 V48|0/1|
|144586611915|A13.45 V56 fixture-only|5/5|
|144586612137|G V56 fixture-only|5/5|
|144586612430|M21 V56 fixture-only|5/5|
|144586611932|A13.49 V56 fixture-only|5/5|
|144586611823|A13.49 V48|1/1|
|144586611985|A13.49 V51 fixture-only|5/5|

V56 fixture-only marker: lostOnly [4,3], busHeldRoller [10,0], reverseByteEqual=true, gameplayAssertionsChanged=false; each five original gameplay markers. V56 original blob 9478a80c6853570e20aa84853a003fa46c10ae77; retain V97 original red independently. F239 V51 bicycle original tairyoku3/speed5/wanryoku4/kyakuryoku5, actual tairyoku3/speed5; gift durability5 actual4/source1000001. A13.49 V51 fixture-only appended [10,0],[4,3], actual bicycle all four values and gift5 usage[]; original V51 blob ea264d8a3d4f8d31e72993e173293ea5d761a861. F239 V48 actual HTTP200, town2, fare500 once, history1, pending null, DB completed; DOM destinationDisabled/vehicleDisabled=true, arrival complete timeout. A13.49 same scenario both false, 1/1. All controlled, candidate pass does not close formal failures. A/G notified.

## V100 independent time [run 47199802383](https://github.com/Prysline/town-kinki/actions/runs/47199802383)
Workflow 040de559b02d94c1603d93665952bf440d31ba32 / 290cb548527b566f4a06bb73465a138711ce7ac4. F239 job144587961867 2/2; U1b.1 job144587962398 2/2. Each solo18+multi18 views at 1440/768/375, five phases (night #333366, morning #ffcc66, day #ffff99, sunset #ff9966, evening #666699), 192 cells, legacy map image, browser America/Los_Angeles vs server Asia/Taipei. Solo actual 23:58 to 00:03 fast-forward offset300000; multi denied403 offset0. Independent V source oracle, controlled server clock, not natural cross-boundary/real-clock/human/visual aesthetics acceptance. U newer readiness changes not tested here.

## V101 family [run 47201314022](https://github.com/Prysline/town-kinki/actions/runs/47201314022)
Workflow 037e30af6ed2af03b741d0a79016c071dc0804af / da217f5e9ebfc3a38d393cef2159e1af827888d6. A13.49 job144593415057 1/1, exact V65 blob e917f9306c0436a244d539da161162d390f8ca60 from archive97fa4f4b2df08996d0b7e567f825ae820aca9a7c. Actual HTTP/Chrome marriage/naming/independence/breakup/third town/literal text/stale scope rejection/retry/restart, widths1440/768/375, controlled memories/child/age, human=false. Not natural marriage or childbirth.

All V97 9 red and V98 1 red remain historical. V99/V100 red remain. No claims of latest post-#278 runtime execution, natural coupon/long-run human acceptance, other gold sources, same-name vehicle selection or #221 intermittent resolution.
