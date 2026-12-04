# V107 — raw browser repeats, append order and source writeback boundary
2026-12-04 UTC+8. Evidence only; no runtime/default tests/active workflow changes. All isolation branches permanently DO NOT MERGE. [V106 full handoff](https://github.com/Prysline/town-kinki/pull/154#issuecomment-7413659693). Historical failures remain.

## #286 initial raw full regression (historical base)
Base 1b54339052f0cca82a3518df5cb4b022fcf1b4b5; candidate 330483b5de8bed70a240787836dc34645adb8cc5, synthetic 985fc363e633203faca2960a9d8bfffabdb20ce3, same tree 6e72437982db6e40a055584bee67b98a9425fed7; synthetic parents exact base/head.
- Push47348606063/job145094771668 actual candidate; PR47348617442/job145094811890 actual synthetic. Both original raw 1020/1020, unique1020 ordered FNV32 a54a4b07, zero fail/cancel/skip/todo, server/app syntax checks. Not current-base merge evidence.

## V106 original browser full-file repeat
[47348155072](https://github.com/Prysline/town-kinki/actions/runs/47348155072); workflow f6958bd9d1897e2b7971e174b5fd76f017459b4a/tree802dfcf1fd814228afd609a560ee682a97baf399, workflow blob eba77b0347c0781f7f52806fa84094d122692285. Raw actual checkout/tree/browser blob printed; Node22.23.5, Chrome158.0.8127.88.
| Job | Target / tree / browser blob | Original repetitions |
|---|---|---|
|145093203330|8ddde0124b460222605cc1f68b213554cdc88e15 / c0bb162446fdd1e65cccee862b370ea7892cb02e / 0e2f983fe6467f9308eadd123669d68dcaf953cc|21/21,21/21,21/21|
|145093203811|f2950545f19a965883fed5a8e78fc4132e241ed0 / f956cdf0a693dbeac7fe6ed4ea9abb414a4e784e / 02e0aede7b570f8c6ed3835637487b29fc272428|21/21,21/21,21/21|
Each 63 TAP entries, 21 unique names, ordered concatenated FNV32 d8552111, zero fail/cancel/skip/todo each attempt. Original unchanged browser files, automated not human. This does not resolve #221 L281 intermittent, #285 old push 1019/1020 or #282 historical failure; all remain retained. Not the newer M/U heads.

## V106 persistent append metadata (not full original item writeback)
[47348355477](https://github.com/Prysline/town-kinki/actions/runs/47348355477); workflow e8483055c4b046e4b22c8139f1642e384f69de45/tree5b8a29fbeefaff437623ae0b7d37a9f0e53c8548, script 2a666556f9fd78fb400df3a62e5166ccc5001fd1. Actual A target 7c755ef4c21bb2fb78c8127d74259a2272aad494/tree7e0aee243409bc31c9dd1558456b7c6d80627b7c; legacy-mono-order c0575024e9118516b9e5b7f206a854ebac20070e; legacy-inventory 9c9f594a895efbc77e8ac79c859910aa54691523.
- V independent 145093901229: 2/2, FNV32 56ebb5bd. Actual treasure/coupon Porsche acquisition in both orders, lines [3000000,6000000] and [6000000,6000001], item IDs [1,2], persisted positions [1,2]. Owner2 empty, SQLite reopen, unknown-origin fixture returns null, rollback restores known order; both raw V106_MONO_APPEND markers. Original append source checked statically, controlled coupon balance/RNG, not full original item writeback, public sale, process restart or human.
- A original 145093900425: 12/12, unique12 FNV32 c1154810, unchanged test blob 7e637a3a39948f077be802bea13b4bb54e945aba; separate from V oracle. Both zero four nonpass. Does not resolve prior dual-vehicle explicit second versus original first eligible difference.

## Static source follow-up (not executed here)
Pinned basic.cgi 557446ddf45cbd903811ac2211961e27ee1a47b8 L2110–2152 classification/sort, L2200–2225 cleanup and zero interval display substitution, L2348–2387 serialize and actual file rewrite, L2395–2445 name/category scan, L2585–2620 sale and writeback; town_lib.pl 531667374809f5b3d42c34c9b0f0c61fa1f0c9ef L331–340 decoder/serializer. At exact cooldown expiry second, depleted row cleanup uses strict less-than; non-gift surviving zero/nonpositive interval is assigned HTML display string at L2225 and then serialized at L2348, unlike a pure read-only projection. Need actual isolated full item subroutine with frozen source and controlled time/file; no new Web defect or adaptation decision asserted by static read.
A candidate readLegacyMonoOrder only returns complete known positions or null, not item sort/cleanup authority; resolvePurchasedDirectSaleCandidate 151d969c7fe134142e420b44d13d734df63cc080 remains read-only, explicit row mismatch and unverified origins blocked. Public sale, original all-origin order, V03/V48/V51, natural/human/long-run remain open.
