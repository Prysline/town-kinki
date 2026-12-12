# V165 — M90–M92 independent HTTP differential evidence

2026-12-13 (Asia/Taipei). This is a documentation-only intake of V164's four fixed lanes, independently re-read in V165. Not a new execution, not eight new game functions, not a human acceptance or full source equivalence certificate. Do not re-count the four dispatch passes in the earlier red run or any evidence already delivered in #351.

## Fixed provenance

- Repository Prysline/town-kinki; permanent isolation `validation/v163-m90-m92-http-20261213` / `4e7e0a3f7950a30b9ade5f8b7144fa5a08a03ba8`, tree `9e47ad299e513c91a04293b958b0615fa45dc933`.
- Driver [.github/validation/v163-m90-m92-http.mjs](https://github.com/Prysline/town-kinki/blob/4e7e0a3f7950a30b9ade5f8b7144fa5a08a03ba8/.github/validation/v163-m90-m92-http.mjs), blob `875bed229bba27bc8144cc04c87ee450417d2da5`. [Fixed matrix/workflow](https://github.com/Prysline/town-kinki/blob/4e7e0a3f7950a30b9ade5f8b7144fa5a08a03ba8/.github/workflows/v163-m90-m92-http.yml), blob `9f95ffbf78f55c785a99d7ea060fbf6d870b5e6e`, contains all 8/9/10/11 file pins. No active workflow or test driver is imported into the formal branch.
- [V164 complete handoff](https://github.com/Prysline/town-kinki/pull/154#issuecomment-7660652280), [original mature evidence](https://github.com/Prysline/town-kinki/pull/154#issuecomment-7660610715), [fixture fix preservation](https://github.com/Prysline/town-kinki/pull/154#issuecomment-7660593391).

## Actual execution: four lanes, two tests each

| Lane | Exact target HEAD | Exact tree | Source pins | Raw job (run 49030750784) | TAP |
|---|---|---|---:|---|---|
| Before / #354 | `5fff3e3452b878216cff779c16a860696abc6af9` | `5d624b50e58638742b359c0c4f03f88f6e9c796f` | 8 | [150813881910](https://github.com/Prysline/town-kinki/actions/runs/49030750784/job/150813881910), 412 lines | 2/2 |
| M90 / #358 | `2bac0bf68ef1bf6fd1337c85c78e2ac50af2cc57` | `2e02ee11a22db8eb778c52a132e7d6efcb0e986f` | 9 | [150813882178](https://github.com/Prysline/town-kinki/actions/runs/49030750784/job/150813882178), 413 lines | 2/2 |
| M91 / #359 | `beb7059ffee4af00131962ba85a14debba439a4c` | `9fcf890160c5509c4fed99a1963ccf1cdf51fc87` | 10 | [150813882164](https://github.com/Prysline/town-kinki/actions/runs/49030750784/job/150813882164), 414 lines | 2/2 |
| M92 / #360 | `d247fee03d00d79360849a8e373cf1eda415965e` | `f0a43bd532cb2c71f3be5f8d42b2d7b352f3c7da` | 11 | [150813882717](https://github.com/Prysline/town-kinki/actions/runs/49030750784/job/150813882717), 415 lines | 2/2 |

Each job completed/success; two identical ordered names; fail/cancelled/skipped/todo all zero. Fixed workflow asserts target HEAD/tree, blob equality, clean before/after, syntax and test exit status; raw pins all match. Original source catalog `dat_dir/syouhin.cgi` blob `0e31ee558db6b450bb11d5029585e84e05484b95` in each lane. Source/route details and price derivation in V164 §2.

- `V163 M90 actual HTTP method Origin body auth and SQLite precedence`: 12 cases, real JSON response headers, method before Origin, Origin before body, body before auth, same-host different scheme existing behavior, SQLite 409, no new user on fault.
- `V163 M91 M92 actual dual-account commerce and ordinary housing lifecycle`: two accounts, default town 0 insufficient funds rejection without write, fixed controlled town 3 bank-funded build 6,500,000, land-only refund 5,000,000, owner isolation, room/config, wholesale purchase, buyer payment 400, cashback 0, strict clear, missing wholesale map rejection, return without replenishing original shelf, persisted receipts and replay after process restart, corrupt map sell rollback, plot restoration, foreign-key check. All four lanes print identical dispatch and commerce markers.

## Historical red retained, not overwritten

Original isolation `c0355dc7d8b623bd5cde7e867a071b2516e5ad4a` tree `5870557527fb8cb427a4010e774de487e8dca1de`, driver `eaf3f26f257c57029c692f6cab1709cc12c99fb1`, same workflow. [Run 49008139743](https://github.com/Prysline/town-kinki/actions/runs/49008139743): before job 150740521959 (428 lines), M90 150740521935 (429), M91 150740521656 (430), M92 150740521926 (431). V165 re-read all four logs: each 1/2, fail=1, others zero; TAP1 passed, TAP2 stopped at driver L86 `house/build` HTTP 400 銀行存款不足以支付建造費. It did not execute the later commerce assertions. The original character starts in town 0: land 50,000,000 + exterior 500,000 + interior 1,000,000 = 51,500,000; test bank 10,000,000 was insufficient. The original fixture incorrectly expected town 3 pricing. V164 changed only the independent driver: verify actual deposit, assert town 0 insufficient/no writes, then use fixed town 3 for the positive lane. No product, target, workflow, odds or original assertion was removed; no blind rerun. This is a diagnosed fixture mismatch and a later controlled positive, not a deletion of the historical red.

## Scope and intake

True HTTP, SQLite and process restart with controlled town, funds, map, stock and fault injection. Not a natural acquisition, actual human, full enterprise/room/commerce or all possible error semantics; same-host behavior is preservation evidence, not a new security policy. No source or product files changed by this intake. AP05/U2a/U1 historical unresolved and natural/rare/long/human scopes remain in [V163 §4–5](https://github.com/Prysline/town-kinki/pull/154#issuecomment-7657194684) and V164 §5. Prior #351 remains merged; its independent evidence counts are unchanged. #351 post-merge raw Push 49030586679/job 150813362944 and #1 PR 49030592850/job 150813381511 both 1168/1168, four zero, two syntax checks, unique ordered names match pre-merge #360; formal 8f48c74519762023142b4c6089507873ff3b3fcb and synthetic fc041a12b124dfa014931b415309415c6780e703 share tree ff9fdbd95d4c93c4a24476fb4297e3323505e71a. This historical confirmation does not substitute for the present intake's required CI.
