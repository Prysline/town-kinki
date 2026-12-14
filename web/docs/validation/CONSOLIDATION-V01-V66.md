# V01–V66 independent validation consolidation

User-authorized consolidation on 2026-12-03 (Asia/Taipei). Original formal base at start: 100131a727ac6e9d15bc32279c20b5557c1d4a49 / b61ae952d4f7e7a6a8a19bf2963e1e494c153e24. Original V PRs had historical DO NOT MERGE labels to keep independent evidence separate from implementation. This consolidation intentionally imports **V evidence only**, not the other-window runtime snapshots inherited by early branches. No historical red is relabeled green and no human acceptance is inferred.

- Each directory `archive/pr-N/` stores exact selected blobs at original relative paths, plus MANIFEST.md with original HEAD and excluded paths. Historic common-test changes in V22, V27, V29, V30, V34 are archive-only, not replacements of current tests.
- Standalone `web/scripts/v*.mjs` and validation documents are copied at their usual paths; where the same name was revised, chronological last version is the working copy, all source versions remain in the numbered archive.
- Old workflow YAML and `web/tests/v*.test.mjs` remain exact archived evidence, not active default CI: they are historical exact-candidate harnesses, sometimes intentionally red. To reproduce, use the archived workflow and original PR head/pinned checkout, or restore its files into an isolated disposable worktree. This is not a current-base compatibility guarantee. The original PRs and branches preserve complete commit histories; do not directly merge those mixed candidate branches.
- Latest handoff: https://github.com/Prysline/town-kinki/pull/154#issuecomment-7352888407. Raw CI links and exact pins remain in the original PR comments. A/M implementation merges remain separate.

## Ordered source PR inventory (63)

| PR | original head | title |
|---|---|---|
| [#154](https://github.com/Prysline/town-kinki/pull/154) | `3f8db52c0b29c44573337e684c21ab05a788e1e0` | test(V01): 模組化前基線與獨立玩家流程（驗證專用） |
| [#157](https://github.com/Prysline/town-kinki/pull/157) | `04e9dfbd153b442ac87270eef1a365b284aaf008` | test(V03): 獨立驗證 AP-05 星期一漏稅修復（僅供 CI，禁止合併） |
| [#160](https://github.com/Prysline/town-kinki/pull/160) | `b455b45fe237c399de6130af42595f7177cb9336` | test(V04): 骰子模組化雙版本獨立差分（僅供驗證，禁止合併） |
| [#163](https://github.com/Prysline/town-kinki/pull/163) | `a12bf654c35045c3237f49acff4bf3ec3f876a96` | test(V05): 工作 HTTP 雙版本獨立差分（僅供驗證，禁止合併） |
| [#164](https://github.com/Prysline/town-kinki/pull/164) | `73dd6e43c5d228301ea335f11a86919adb0011b4` | test(V05): 職業介紹所雙版本 Chrome 獨立差分（僅供驗證，禁止合併） |
| [#166](https://github.com/Prysline/town-kinki/pull/166) | `d882df39c48fbefb4f36ef86c698449718fcaa05` | test(V06): 工作 HTTP 修正版本獨立複驗（驗證專用，禁止合併） |
| [#167](https://github.com/Prysline/town-kinki/pull/167) | `fb154f1304f67c3bc43e09cd27492e5658d4976a` | test(V07): 股票首次交易週一稅務及故障原子性（驗證專用，禁止合併） |
| [#168](https://github.com/Prysline/town-kinki/pull/168) | `23694eaeef2ad68acc560683a57a54a67846427c` | test(V08): 股票合法玩家入口真 RNG／時鐘（驗證專用，禁止合併） |
| [#169](https://github.com/Prysline/town-kinki/pull/169) | `ce5c70d42379f53ad7b7227453797761f91686ed` | test(V09): 股票返回雙回應遺失 Chrome 獨立驗證（禁止合併） |
| [#170](https://github.com/Prysline/town-kinki/pull/170) | `05f833fb7896eca81c2975a0481baabb2312bcad` | test(V10): 股票同步修正 exact 候選獨立複驗（禁止合併） |
| [#171](https://github.com/Prysline/town-kinki/pull/171) | `537e07d282ace9c69ebdb86b9d1a86073b1005cf` | test(V11): 企業跨帳號收益與週一稅務獨立驗證（禁止合併） |
| [#173](https://github.com/Prysline/town-kinki/pull/173) | `76837375a58b81ac893102fb2df37173e048c3d3` | test(V12): 入浴漏稅修復多人所有權與週一獨立驗證（禁止合併） |
| [#174](https://github.com/Prysline/town-kinki/pull/174) | `76cf924359fcf6397623afd7e978896a6c22c3b2` | test(V13): NPC 百貨真 Chrome 前後差分（禁止合併） |
| [#175](https://github.com/Prysline/town-kinki/pull/175) | `4023d011982da51d473fa5af1ddbe328eb78604b` | test(V14): 企業真 Chrome 建造教育改裝與重啟（禁止合併） |
| [#176](https://github.com/Prysline/town-kinki/pull/176) | `fe2663627520d91756b9876aaf1b3f973dfa6d85` | test(V15): 企業三條 HTTP 週一稅務獨立驗證（禁止合併） |
| [#177](https://github.com/Prysline/town-kinki/pull/177) | `3dae974924d04fbaa8d1cdaf77c3c18c36b60d18` | test(V16): 企業每日主動存取／被動收款真 HTTP 差分（禁止合併） |
| [#178](https://github.com/Prysline/town-kinki/pull/178) | `6bd06f44e5eff6a8137f521c82a685a68cd6c5ae` | test(V17): 企業改裝 UI 修正重驗／留言板權限（禁止合併） |
| [#179](https://github.com/Prysline/town-kinki/pull/179) | `95a4bea4832a6ea6a2eaf2dcff1842e8c979d7a3` | test(V18): 企業 TDZ 修正候選原斷言獨立複驗（禁止合併） |
| [#181](https://github.com/Prysline/town-kinki/pull/181) | `3310bcc7f9542341563a82c206d7fa09ad5fa5c1` | test(V19): 百貨靜態修正後15節點原斷言複驗（禁止合併） |
| [#182](https://github.com/Prysline/town-kinki/pull/182) | `a0a2ef928698f28e1be73b1da5db47c80153921f` | test(V20): C聯賽建角等待條件診斷（禁止合併） |
| [#183](https://github.com/Prysline/town-kinki/pull/183) | `b4a3aef3bf8f313c814ff67d1b5a8ff785a463d8` | test(V21): 企業役員留言板真多人 Chrome／DOM 安全（禁止合併） |
| [#184](https://github.com/Prysline/town-kinki/pull/184) | `25828545da0cac5afbe6944a32bf179fda74502c` | test(V22): C聯賽真建角等待契約修正（禁止合併） |
| [#186](https://github.com/Prysline/town-kinki/pull/186) | `bd630e125aca288d2d50fab0994b56fba70989a9` | test(V23): 企業役員跨日收益順序與縮額原子性（禁止合併） |
| [#188](https://github.com/Prysline/town-kinki/pull/188) | `8acf56c7c2f5c875ed8ac29cf4a5f25fa3210c8e` | test(V24): 住宅玩家商店模組化前後真 Chrome 與 SQLite 差分（禁止合併） |
| [#191](https://github.com/Prysline/town-kinki/pull/191) | `95221a6937cf87333988812091ebe6c457818d7e` | test(V25): 製造住宅商店闇市真Chrome及跨頁回執（禁止合併） |
| [#192](https://github.com/Prysline/town-kinki/pull/192) | `e9cb6bc19d78a961dbb793cb24e2a7982b037af8` | test(V26): 自販機模組化前後真Chrome及SQLite差分（禁止合併） |
| [#193](https://github.com/Prysline/town-kinki/pull/193) | `c1d96bde39b62702c53fe5c96a01a8ec7bf43e47` | test(V27): 回收商店模組化前後真Chrome及SQLite差分（禁止合併） |
| [#194](https://github.com/Prysline/town-kinki/pull/194) | `8e80f1e5eac9703986f9df49b2fdca84ff610f66` | [V28] Equipment view independent Chrome/SQLite differential — DO NOT MERGE |
| [#196](https://github.com/Prysline/town-kinki/pull/196) | `414bed879e28abae4417657645e0700704b2775a` | [V29] Gift view independent Chrome/SQLite differential — DO NOT MERGE |
| [#198](https://github.com/Prysline/town-kinki/pull/198) | `1051f0045458179b3b24a63e6c0489b59e04f7d6` | [V30] J-4b independent WAL upgrade and transaction regression — DO NOT MERGE |
| [#201](https://github.com/Prysline/town-kinki/pull/201) | `365a7fe8083e538b1026cf330dc887afb17c0945` | [V31] Mailbox three-way Chrome/SQLite differential — DO NOT MERGE |
| [#202](https://github.com/Prysline/town-kinki/pull/202) | `78012278efc7eb920b9ded368c34377798930222` | [V32] Dining three-way Chrome/SQLite differential — DO NOT MERGE |
| [#203](https://github.com/Prysline/town-kinki/pull/203) | `04216ba4d1202058010ad8857a82600acea9f360` | [V33 validation only] Original house rebuild gate, stock reattachment and replay |
| [#204](https://github.com/Prysline/town-kinki/pull/204) | `ab2b538480390fe04952d30c7aee5c141c39e4ef` | [V34] Midnight clock event independent regression — DO NOT MERGE |
| [#207](https://github.com/Prysline/town-kinki/pull/207) | `8082540263e3974f2481e2e9d48a3733da0fde3f` | [V35] SC02 family persistence independent — DO NOT MERGE |
| [#210](https://github.com/Prysline/town-kinki/pull/210) | `f37806177057d2f3de622fe5986eeaaa08c96e7e` | [V36] Coupon HTTP source and persistence differential — DO NOT MERGE |
| [#211](https://github.com/Prysline/town-kinki/pull/211) | `5cef24de10721d3ac70c02658719f1fbe6e086d4` | [V37] Fishing HTTP and SQLite differential — DO NOT MERGE |
| [#212](https://github.com/Prysline/town-kinki/pull/212) | `65985b04c31fe0ce45779eb419c2e36a7bfab88f` | [V38] Family gift and shared mailbox independent verification — DO NOT MERGE |
| [#214](https://github.com/Prysline/town-kinki/pull/214) | `4b614be8f3602165c6cd4e7e80ada1a1064005ce` | [V39/V40] Coupon and fishing three-way Chrome/HTTP/SQLite differential — DO NOT MERGE |
| [#217](https://github.com/Prysline/town-kinki/pull/217) | `856e1e531183f5a098c0281cb531ab6bc44618ac` | [V41] Spouse residential board HTTP ACL and revocation — DO NOT MERGE |
| [#219](https://github.com/Prysline/town-kinki/pull/219) | `6d5af914bbc720c1e90e6346fbe093ae13ac7877` | [V42] Independent real Chrome family consent and persistence — DO NOT MERGE |
| [#220](https://github.com/Prysline/town-kinki/pull/220) | `6877403e18a209f96188763ab78778dd594b279b` | [V43] Family food acquisition HTTP + SQLite — DO NOT MERGE |
| [#223](https://github.com/Prysline/town-kinki/pull/223) | `b1db39f253739f577bfb2af94c919112a450a56c` | [V44] Family daily settlement and rank receipts — DO NOT MERGE |
| [#224](https://github.com/Prysline/town-kinki/pull/224) | `a5cfa71ec1ed82ecc87750a1b3818acf0f911411` | [V45] Late family response account isolation — DO NOT MERGE |
| [#225](https://github.com/Prysline/town-kinki/pull/225) | `15da3499ceb05ea6de8f4ba34eb518939c1ee500` | [V46] Spouse shop Chrome and actor funding — DO NOT MERGE |
| [#226](https://github.com/Prysline/town-kinki/pull/226) | `4634c3e11b7673c07b40567fd4f5c3b03ab74568` | [V47–V49] Crafting, road, station three-way differential — DO NOT MERGE |
| [#229](https://github.com/Prysline/town-kinki/pull/229) | `acf3e34f14eb43e2c4f2608f80cc233e534b4ea0` | V50 family display and original wire independent validation |
| [#230](https://github.com/Prysline/town-kinki/pull/230) | `cfacbea4d3f3363559b2d1200f488172164a3cd3` | V51 strict original road branch differential and historical Chrome isolation |
| [#232](https://github.com/Prysline/town-kinki/pull/232) | `d179b250f782f00a2c769aec90d418fbcf0f3bc1` | [V52] A13.18 family town news independent integration — DO NOT MERGE |
| [#233](https://github.com/Prysline/town-kinki/pull/233) | `61b6126471456280d5a8f477d0b39c7c7b27daa8` | [V53] Legal original material purchase and crafting — DO NOT MERGE |
| [#235](https://github.com/Prysline/town-kinki/pull/235) | `dc5bf5797a1c65dd7e430dce502c036c2cb4ad24` | [V54] Original family expiry news independent — DO NOT MERGE |
| [#237](https://github.com/Prysline/town-kinki/pull/237) | `388ff5aa48c79e2127336a211c979df8b0c1c45d` | [V55] Historical B league Chrome creation isolation — DO NOT MERGE |
| [#238](https://github.com/Prysline/town-kinki/pull/238) | `7647c4e54a880a7490cfdc71e1be1b57ba65c820` | [V56] Remaining original road travel branches — DO NOT MERGE |
| [#240](https://github.com/Prysline/town-kinki/pull/240) | `a9e869d117df25b226c2f2edb741e8b9ca1aae3f` | [V57] Bounded production RNG and wall-clock road verification — DO NOT MERGE |
| [#241](https://github.com/Prysline/town-kinki/pull/241) | `91413ce16f5e8bf88a84d9bce83f6731bf986c9f` | [V58] Natural shelf and wage-funded crafting — DO NOT MERGE |
| [#242](https://github.com/Prysline/town-kinki/pull/242) | `55ac3933bcfd984007216618dce07d9f9cb4051f` | [V59] Coupon capacity and zero-row independent integration — DO NOT MERGE |
| [#243](https://github.com/Prysline/town-kinki/pull/243) | `ad77d3fa12e45ee430cc8bee1967d996dbff5bf5` | [V60] Original crafting chain and twelve formulas — DO NOT MERGE |
| [#244](https://github.com/Prysline/town-kinki/pull/244) | `883e5b3238f465791287f938c8377424514261d4` | [V61] Osaka reward to rare recipe crafting chain — DO NOT MERGE |
| [#245](https://github.com/Prysline/town-kinki/pull/245) | `f6fea2930ff6d26c07e0474271d0b240b9cf8391` | [V62] Gold material source differential — DO NOT MERGE |
| [#246](https://github.com/Prysline/town-kinki/pull/246) | `32beb7f8e7f2ba658125a069a66ca8282905f8fa` | [V63] Paid crafting Chrome three-way differential — DO NOT MERGE |
| [#247](https://github.com/Prysline/town-kinki/pull/247) | `26478d3f9bf5a71cccfc50ca54579e752910a860` | [V64] Strict V48/V51 original re-test on A13.27 — DO NOT MERGE |
| [#248](https://github.com/Prysline/town-kinki/pull/248) | `97fa4f4b2df08996d0b7e567f825ae820aca9a7c` | [V65] Family news actual Chrome independent — DO NOT MERGE |
| [#249](https://github.com/Prysline/town-kinki/pull/249) | `719e2a20ad7fc3b00f0699e86b83407f0386cfb8` | [V66] Event coupon acquisition chain independent — DO NOT MERGE |
