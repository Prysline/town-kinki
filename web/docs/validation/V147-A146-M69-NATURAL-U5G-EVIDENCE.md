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
