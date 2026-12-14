# V141 — U5f 與 M1 fixture 獨立證據
2026-12-10 Asia/Taipei。V139/V140 原始執行、V141 重取原始；僅成熟受控證據，非正式真人驗收。

## U5f 醫院／溫泉
- before #321 4c5107729a3a3a3ba2db8352be7d986221124ec6 / tree 8d618f914a21547c8ad0c9b5480507ec6580bef1；after #324 809633ebc4f96fc73082c5f6d3c10597e94867b9 / tree 63d114f852634018465948570ae247fd31c6b257。
- 隔離永久 DO NOT MERGE：10f92e54a389f6525648cdd12bc1b52642345678 / tree e974ac3ebfbdf4de35c438004a2380205bac52ec；workflow blob 8272038294d48dadfc0dab11dd8848cb4d940acf；原#324 test blob 8def1f214608fa3fbed32bd054e0a22a2a8d4750。before暫存variant before不要求新CSS，after原封另驗44px/不越界。
- [before](https://github.com/Prysline/town-kinki/actions/runs/48309765715/job/148323508819)、[after](https://github.com/Prysline/town-kinki/actions/runs/48309765715/job/148323508353) 各375行、1/1四零、同名。U5F_HEALTH_ONSEN_CONTROLLED：受控110200，預防治療10000、健康50、koukyuu浴200、餘100000、普通銀行不變，八選項/API、原背景、active reload同bathId1、真離開且不再扣款，1440/768/375，human=false。
- 非自然收入、真人、目視全稿、全疾病/八浴、長期效果、入浴稅務、實際程序重啟；不銷AP05歷史間歇與真人C8。[V139](https://github.com/Prysline/town-kinki/pull/154#issuecomment-7552275281)。

## #337 M1 住宅商店 SQLite fixture 有限等待
- before #324；after #337 ee4fe9109b8100a3995d54a5c22e5b8142a0f5c7 / tree 66517f68b06d0aa9b393d6c6c9587d2d6940ead4。唯一 browser-viewport-smoke.test.mjs +6/-1，old 5ee039a6cc1ad27c0059f1695dd0425f92268edd → a15d5c70223d88add75a19186b7fe9d67f2e3e93。fixture PRAGMA busy_timeout=5000 與 changes=1，無runtime或原交易斷言變更。
- 隔離永久 DO NOT MERGE：340f7d73aad15c45c2360f82e12ea5d291b6f8a0 / tree eeaa5b5e562440bd15cd745ed7f93148dc07eadb，workflow blob f4d0fb85ec08665d17de7052faf1d09408ae398c；V131 preload來源 c264c5dc139c7c0a0b27440ae1f9c1cd96ad907a。
- [controlled-before](https://github.com/Prysline/town-kinki/actions/runs/48352783344/job/148477630470) raw432：真HTTP GET state→settleBankInterest→settleSnapshotResident→snapshot；server pid2537 BEGIN IMMEDIATE ns340341612338，fixture pid2521 enter340351381667/error340351526307 ERR_SQLITE_ERROR database is locked，COMMIT341052509600。原case 0/1 fail1其餘三零，外層診斷預期失敗，不是通過。
- [controlled-after](https://github.com/Prysline/town-kinki/actions/runs/48352783344/job/148477629894) raw423：server pid2569 acquire211622703679，fixture pid2553 enter211631141730，COMMIT212333529674，fixture ok212361469024 changes1；等待730.327294ms、COMMIT後27.93935ms完成。後續原住宅商店真Chrome 1/1四零。
- [original-after](https://github.com/Prysline/town-kinki/actions/runs/48352783344/job/148477630546) raw422：原封無preload 1/1四零。兩正證同名「Chrome M1：多人住宅商店屋主改價、訪客真實購入、收據與三視埠」。
- 有限等待對指定受控重疊有效；歷史 TAP147/153 原紅保留且實際持鎖者未知，不推定歷史根因，不銷TAP137及其他問題。受控資金/故障同步、非自然合法全流程或真人。[V140](https://github.com/Prysline/town-kinki/pull/154#issuecomment-7558852455)。

## #334 合後原始及獨立紅燈
- #334正式442d7a02c40043a5f225969b2b17ca7732585aee / tree bd3316b60edff92a224abd2771a9f8cc13f8b6d9，#1 synth63e96e8c662349536294673d3d5e1f031e4644f2同tree，父master f74e077780ed96f9b271f66e5afe63037c7c7403/formal。
- [Push](https://github.com/Prysline/town-kinki/actions/runs/48353305593/job/148479506408) raw7110 1094/1094四零雙syntax；[#1 PR](https://github.com/Prysline/town-kinki/actions/runs/48353321310/job/148479562190) raw7123 1093/1094 fail1、其餘三零、未後續syntax。兩者與#337 Push原始1094名稱逐項同序unique連號。
- TAP1080 U2a L318/L283/L351 trusted dx220、inside preview-map、325/598、scrollLeft0→0；歷史TAP1074/1075同表徵、V138觀測1/1不銷紅。#334僅兩文件，U2a blob b8e88a065c9b6d61f868ef0d02de579d6a21c03a未變；未確診產品或harness根因。[U通知](https://github.com/Prysline/town-kinki/pull/330#issuecomment-7561947796)。
- 合計四指定受控正證及一預期失敗因果對照（既有V139/V140執行，不重計）；不等於完整遊戲驗收或發布，不銷其他紅，不阻無關移植。
