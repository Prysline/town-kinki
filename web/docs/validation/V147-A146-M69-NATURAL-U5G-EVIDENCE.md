# V147 — #146、M69、自然玩家及 U5g 獨立證據
2026-12-10 Asia/Taipei。V145–V147 已完成成熟證據聚合；歷史紅燈不以後續綠燈銷案。非真人完整驗收、非發布、非平衡性證明。

## #146 居民能量條
- 固定 before #334 442d7a02c40043a5f225969b2b17ca7732585aee / tree bd3316b60edff92a224abd2771a9f8cc13f8b6d9；after #146 a89832a23f27072a022484c59aa01b122a404611 / tree e4b804d7f312732297ec4692a653488c486210a7。
- 隔離永久 DO NOT MERGE 830480588b9b6c7b01a47455bed9a7972945ac1f / tree e3ed4615c0f2933fb1fe98f270e6942258884c10；workflow blob 2d1dc8c946ce46be7dd2da57eb22280b7f5516ed，前身 36990a0bae7fb0721aafdb21a35eb979a5fe1870，僅 HOME→HOMETEST +3/-3，逆全文相等；原測試及 pins/clean guards 不變。
- [before theme](https://github.com/Prysline/town-kinki/actions/runs/48384812702/job/148592255684) raw418、[before viewport](https://github.com/Prysline/town-kinki/actions/runs/48384812702/job/148592256093) raw413、[after theme](https://github.com/Prysline/town-kinki/actions/runs/48384812702/job/148592256168) raw436、[after viewport](https://github.com/Prysline/town-kinki/actions/runs/48384812702/job/148592256250) raw413，各1/1四零、固定 pins 及前後潔淨。
- after theme 18組（單機五時段×三視埠、多人夜間×三視埠）身體21/21、頭腦23/23、100% 與摘要一致、4/8px、visible/fits/count1，human=false。滿能量限定；非真人、全能量範圍或全原稿目視。先前 units 72/72、73/73 已核，不重計。
- 歷史診斷 run48383096919 四個 job TAP1/1 仍 exit1：各12個 Chrome/Fontconfig 未追蹤快取污染，根因 HOME 被 blob 值覆寫；原紅保留。[完整 V145 證據與原始索引](https://github.com/Prysline/town-kinki/pull/154#issuecomment-7574276394)。

## M69 銀行稅基保存獨立差分
- before #342 a526ec1cbb6567429c8539678957798d0f2290cc / tree 710d3bdaa4b1a725c5e33a15e5fd00ec00260d62；after #338 e01a218d28c63ae3f7f5900b704b4c5db6b6962b / tree b7e92f03a8d0e804fc733ae1ef5d99d19b77e893。
- banking.mjs ba5ba678b4903e8eef3a69dd5c95592073325200→4504f353f2ff2f6064c86e387be9aab0480d9ec3；新 bank-tax-snapshot.mjs fc1ce6ded8c8b05a887b15f75f5b2f2258dc582f、test ad957063db94cba73718b34211f1cd100d7b49c5。原版 town_maker.cgi 固定 e2e01d76005de936b31ce35cd7230fa9793b08a8 L218–332 前次稅基及資產公式；保留 Web 既有安全整數及非負適配。
- 隔離永久 DO NOT MERGE c69be567ac8d0d154dab00bded3ffe8decb6224b / tree ba2f0451c1db0d75885d7c205ddfcdd6d19b72f1；workflow 979db21f529b1a04bb9d42665e1b93abcee17520。
- [before](https://github.com/Prysline/town-kinki/actions/runs/48467718916/job/148883878641)、[after](https://github.com/Prysline/town-kinki/actions/runs/48467718916/job/148883878704) raw各648，31銀行/投影/升級/週一訓練+3原 HTTP（週一、單機完整循環、多人跨帳號重啟）+3同一 M69 新增專項（before scratch exact test 配原實作、after原封）；雙37/37四零，同名同序，潔淨。74次指定前後執行不是74項新增功能。受控跨日等不代表自然長程。
- [完整 V146](https://github.com/Prysline/town-kinki/pull/154#issuecomment-7579862219)；[M69 通知](https://github.com/Prysline/town-kinki/pull/338#issuecomment-7579963942)。

## 自然條件單機玩家連續性
- 同固定 #338、隔離 driver 7dff2db2b43ba535226188fedb67df8f6d49fc59；[原始 natural](https://github.com/Prysline/town-kinki/actions/runs/48467718916/job/148883878317) raw369 1/1四零、潔淨。
- 真 HTTP 全新角色、合法試玩街區、實際工作薪資1000、自然 RNG 擲骰總9輸10000、總7贏10000，真實經過300299ms、20次輪詢、兩次程序重啟、同請求重送及冷卻提前拒絕、稅基101000保存。human=false、fixture=false、clockInjection=false、rngInjection=false、fastForward=false。
- 自動化自然條件證據，不是人類玩家、全部低機率、跨帳號自然長期或全域正式驗收；不將自然五分鐘等同全遊戲長期。

## U5g 雙骰原稿介面獨立差分
- before #338；after #330 ddb635012efdec47be7052ca11d6ac1b26e2ff04 / tree 0e4d3d0b6d44ecd4cef76e302f9a97fe0fc39153；三檔差分 style import+1、新 ui-dice.css+41、U1 test+73；server/dice/app/helper 原封。
- before 原 style 24606dfe65d24bda6df17e106abb071a7d4f75e4、theme f4dfa309bc58c3c7dfe52043a0e9763cf9096481；after style 3766fcd70d421ee9cd3db491f291d4bb5fed0b61、theme 5e8e639083dece9953f890df9b6d249acd8d2f4f、css e2c8b11a7fd781d59a20f1998c40d70604e48ffa。
- [before](https://github.com/Prysline/town-kinki/actions/runs/48504354309/job/149006313725) raw437、隔離 081b15cb0866f1032a4771f5f49721919268aa0c、暫存 derived 1403e7eb40e018c9ae6592866551cb29ecc36b20，after 原 test 僅對新 dice CSS 斷言設 before 條件、逆全文相等，其餘 after 斷言不變。1/1四零、solo 真 RNG +10000（100000→110000）。
- [after](https://github.com/Prysline/town-kinki/actions/runs/48504926039/job/149008275922) raw442，隔離 29f28b53d7b322880ed300e98a4dd3d4d87a2c3a / tree 368df83b380491e734a699e4f93200a6d0c8a07a；workflow 28dc957a72d2b196ec4bb286119bf89967e87ab4、derive 6d7966b9a41eb373239ee84a0e8a0cf42e18af0e。原封 1/1四零、solo 真 RNG -10000（100000→90000），七檔 pins 相等、前後潔淨。before/after 同名測試均成功。
- 三視埠1440/768/375、原生確認、真 RNG、下注/現金/銀行/冷卻/重載歷史、多人未配置禁用；after 新 CSS 邊框及44px/不越界。human=false。不同自然輸贏各自按契約結算；非真人、自然等待五分鐘（另有上節）、全機率或全原稿目視。
- V 自身兩次 after checkout/pin 前置失敗保留：149006313795 raw379、149007389405 raw386，style SHA 抄錄漏字元，未進 TAP；修正後原測試/固定版本不變。[完整 V146 診斷](https://github.com/Prysline/town-kinki/pull/154#issuecomment-7579992022)。

## 紅燈邊界及正式收錄
- #333 歷史 TAP141/152 原始紅保留。固定原 Push/PR 同 tree 觀測兩組各1/1，未重現；可能受觀測時序影響，歷史根因仍未知。[診斷通知](https://github.com/Prysline/town-kinki/pull/333#issuecomment-7580015178)。不得推定 TAP132/137、U2a、AP05、TAP147/153 或其他歷史紅已解。
- 本次僅新增成熟證據文件，沒有產品、測試、規則或工作流程差分；不重寫75 ID/14領域矩陣或完成率。正式合併依本候選最新 required CI，合後再取雙原始。#332 High/Low 的 V 獨立差分及自然十分鐘仍另行執行，未在此宣稱完成。

## V148 增量：U5g.2 與自然 High／Low
- 此增量取代上節「仍另行執行」的待核狀態；原 V147 證據不改寫。before #330 ddb635012efdec47be7052ca11d6ac1b26e2ff04 / tree 0e4d3d0b6d44ecd4cef76e302f9a97fe0fc39153；after #332 8ac1b219f6e8141046dbe0613917d9c2bef6c3a6 / tree 0808e22e77c66c4e020f77353d054f50cba42667。
- 隔離永久 DO NOT MERGE 98326bb622bda830fd6d2dafe8ade91f809c29ba / tree 44980dcb24861b6cf4cae18e189407670dd08840，workflow 1670aeeb1c95eaf7d34a7ffba1ee4bb56d44b4c4、derive ff875ad75ca91147b385a52b8643e2e08459da11、driver e1072b50dc489b7828d03c422a7c3325bbffc402。
- [before](https://github.com/Prysline/town-kinki/actions/runs/48516819610/job/149048958361) raw444、[after](https://github.com/Prysline/town-kinki/actions/runs/48516819610/job/149048958232) raw443，各1/1四零、8/9 pins、前後潔淨；before exact after test 92f91a6f410641b3b5111e16442624121de559f3 暫存 4b78c2d776fa5a33ee80e19af01c2c75b01db64c，僅新增 HighLow CSS before 條件、逆全文，其餘既有 after 斷言不變；after 原封。firstComparison=0，抽5/1均+10000、原生確認、三視埠、600000ms 冷卻契約、reload、multi 未配置禁用，human=false。
- [自然十分鐘](https://github.com/Prysline/town-kinki/actions/runs/48516819610/job/149048957673) raw374，exact #332、server f905b1491aab412846217f981de4903c2205670b、高低核心 9939d7197e3823efc7f0fdd9c8317d2b0e4d6d36、banking 4504f353f2ff2f6064c86e387be9aab0480d9ec3，1/1四零、潔淨。合法新角工作薪資1000、真 wall600290ms、30 polls、兩次程序重啟、重送／提前拒絕；首 hi 前牌null抽3、1→2、+10000，次 low 前牌3抽5、2→1、-20000；稅基91000。human=false fixture=false clockInjection=false rngInjection=false fastForward=false。自然未命中同點雙倍，不代表全部低機率、真人或長期驗收。
## V148 增量：U5g.3 三獨立牌桌
- before #332；after #335 85a43dfdc597e9e70e1eec007eefa532c13e7ca5 / tree 4f5a189d1d40d9e038e2c28c3d01fe16ccbaca8b。style import+1、新CSS+45、U1 test+89；核心 a0a3cfaabfc9462feb331a84cd94e909a00863e4 不變。
- 隔離永久 DO NOT MERGE a0e95b5595da53dfb6f05009b4eedb101c9dcaa4 / tree 4cf2a3faa20ae54f6fa0d68e9ce5a6edf01beb70，workflow 272ce820346e28f82e6c8c3e3430b45520738e48、derive 8f40bf5ff804e327764d48485b7aea9f6b25480f。
- [before](https://github.com/Prysline/town-kinki/actions/runs/48517683000/job/149051925639) raw453、[after](https://github.com/Prysline/town-kinki/actions/runs/48517683000/job/149051926503) raw452，10/11 pins、clean、雙1/1四零，before 暫存 exact after test 28cfcb90d06a70943136c5cbab8a41eeba8700e4→4b36539dfb32d11a804e1303359ed12665a44574，只在 donutsOffice 調整新CSS before條件，逆全文，其他既有 after 斷言不變，after原封。
- solo 三局 before 抽1/4/1，+10000/+20000/+100000，現金100000→230000；after 抽2/3/2，+10000/+20000/-100000，現金100000→30000。三桌原牌數/實際結算/各桌隔離、原生選擇確認、reload、三視埠、multi未配置禁用，human=false。非真人、所有牌局/自然冷卻/全部機率或全原稿目視。
## V148 增量：#346 歷史同類紅燈與 AP-05 觀測
- #346 前一 head 79375ad26f1f939d1aeeb63064f82ac9ade8e658 / synth 124f62fb50b00a506e2cb282ebdbc043357da50f 同 tree 16ba1b9234ee1feb57e2f4018c28462947e0fcf9，相對 #335 唯一33行doc。[Push](https://github.com/Prysline/town-kinki/actions/runs/48517232883/job/149050376519) raw7162 1097/1098，TAP157 AP-05 L2253:82 #solo-continue zero-size、fail1其餘三零，無後續syntax；[PR](https://github.com/Prysline/town-kinki/actions/runs/48517243373/job/149050410024) raw7176 1098/1098四零雙syntax。未合併該head，原紅保留。
- 固定原測試 9ca0733550c6c531536a574a045d8f8e2b83e83e；隔離 0e474fd13b4d756e009e1911b35b5eaf5ed93acf / tree 5c1915d7eedb2ac6cf49b461a968662cf38f96a0，derived 03f9de3da8335f4caa6a725b1b82c9d15ec6c461 逆全文，原等待/點擊/斷言保留。[正常觀測](https://github.com/Prysline/town-kinki/actions/runs/48560719770/job/149202003531) raw415 1/1四零，四城八溫泉格/C聯賽原受控圖、實際click，四次新navigation/HTTP200，game可見、lobby隱藏，continue未點。實際瀏覽器的獨立空document witness證明缺DOM時原!?.hidden兩判斷均true而===false均false；不是自然重現。 [750ms全網路延遲](https://github.com/Prysline/town-kinki/actions/runs/48560719770/job/149202003270) raw482 0/1 fail1其餘三零，首城重載原有限等待逾時、state HTTP200約12066.6ms，末12794.4ms game/lobby均隱藏；無click probe、非原zero-size重現。兩組post clean。初版生成器ReferenceError兩job149201637131/149201637840 raw380留存，修正唯一snapshot binding後才執行，非產品紅。歷史實際根因仍未知，不銷#333/TAP132/137、AP05或真人C8；不以後續綠燈抹去本紅。
- 正式已前移 #343，故必要同步時聚合上述三類新成熟證據與紅燈界線，不另起純文件小PR；本候選仍須最新雙 required 原始合格才可正常 merge。

## V149 增量：#343 一般站內信 K 點附件獨立契約及真舊版 SQLite 升級
- 固定 before #335 85a43dfdc597e9e70e1eec007eefa532c13e7ca5 / tree 4f5a189d1d40d9e038e2c28c3d01fe16ccbaca8b；after #343 b75e3268a20c4c149ffca431d6c22ef343236b30 / tree 00b4b80910b2682eaa31624e1f31255268671eda。隔離永久 DO NOT MERGE 72dbd91f6af1d30c5307badef28bf30d6ccdc6af / tree 9beaee4274e7661eb3d03f20602f2b7e18f354ab；workflow afe3122371edda08bf6a6a85f1c47af4f440a6bd、driver 4fb554feb57b982b86860fec671075f0229bd7b8。
- [before](https://github.com/Prysline/town-kinki/actions/runs/48561881382/job/149206130045) raw468 9/9；[after](https://github.com/Prysline/town-kinki/actions/runs/48561881382/job/149206130525) raw515 13/13，四零、9/10 pins、前後潔淨、原9同序+4。來源 command.pl 56ab47085701368c2812f8a676a7fe3910406570 L2603–2639/2824–2938；一般信選填K點、收寄雙份及扣增點，Web 原子安全、舊零附件 DTO 不變；複合附件仍非本範圍。
- [真舊DB升級](https://github.com/Prysline/town-kinki/actions/runs/48561881382/job/149206130607) raw411 1/1四零、各7 pins、雙潔淨。真#335建三帳號、兩份原信後停程序；受控K點[12,-4,8]，真#343啟動原DB新增兩欄、保留舊列/日期/FK/DTO；舊零附件重送、同ID變更拒絕、合法附件5、餘額不足拒絕、第三者刪信拒絕、兩次重啟及重送、本人刪信不動對方及資產；末K點[7,1,8]、mailboxCounts[1,2,0]。human=false controlledKpointFixture=true realPreDb=true realHTTP=true。非自然K點取得、真人、全部複合附件或23新功能。[V148 完整原始索引](https://github.com/Prysline/town-kinki/pull/343#issuecomment-7588415468)。
## V149 增量：歷史間歇紅與必要正式基線前移
- #346 head 7a972561d131f133b68a305fee56952a69c4312c / synth b2a58329dce4938937e5dcf5eef9f13f8ffc6b78 同 tree a8fe1be7786907a896b73e3af53a650bfaf1c0f0；[Push](https://github.com/Prysline/town-kinki/actions/runs/48561369440/job/149204309632) raw7184 1102/1102四零雙syntax；[PR](https://github.com/Prysline/town-kinki/actions/runs/48561380453/job/149204352043) raw7194 1101/1102 fail1其餘三零、syntax未行，TAP1082 U1 Chrome theme evening L207/278/431/1002。多人1440/768 evening marker後第三視埠未達，run跨台北22:00，固定phase跨自然邊界是待證假說，無失敗時server/DOM實測，未確診。不合併該head、不銷前AP05紅。
- #340正式46e2bf06333c45f80548f4b6998aed92c0e61add/tree1ea19af5b42bb9b170451ba5bd95b035d07e89bb；#1 synth1b50be3db2abadd433e7505925a3f5242cc18b77同tree。[Push](https://github.com/Prysline/town-kinki/actions/runs/48562354553/job/149207837655) raw7205 1104/1105 fail1其餘三零、syntax未行，TAP143 戰鬥事件#38 L1234:80 #solo-continue zero-size；[#1 PR](https://github.com/Prysline/town-kinki/actions/runs/48562367291/job/149207882629) raw7219 1105/1105四零雙syntax。原 test 9ca0733550c6c531536a574a045d8f8e2b83e83e，L1233/1234與AP05相同 !?.hidden 缺DOM真值缺口，未證實實際因果，不歸因住宅差分。保留兩原紅；通知 [U](https://github.com/Prysline/town-kinki/pull/336#issuecomment-7589267514)、[M](https://github.com/Prysline/town-kinki/pull/333#issuecomment-7589268586)。
- 真正式已前移至 3571ed024ae0a058bd4dcc563f97fc0d0691935c / tree 30549f0b6ddd2d0ffb082bac96c871e24a1e89ed，必要同步時聚合#343既有成熟證據；非為求綠重跑，不新增產品或測試差分。仍需最新雙required原始及保護核證方可合併。
