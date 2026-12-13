# V167 獨立成熟證據：房間、卡牌與普通出售
日期 2026-12-13（Asia/Taipei）。只保存指定獨立證據；不新增產品功能、測試、原始來源或 workflow。原版忠實移植與真人完整驗收分列。
## M94/M95：三段固定版本 6/6
隔離 `validation/v166-m94-m95-http-20261213` commit `d5f8529b87ae76fb72429bc6991019b8b14f5999` tree `f0acbe789df2222f6bd6715529abeec5a871036a`，driver `e5530eb56164ad598c642363a66f4c5cc1fb47d4`、workflow `2cde9160f31442571d4dad6c0ab2332891fd10ed`。
| 固定 target | tree | 原始 job（run 49051307365） | pins / TAP |
| --- | --- | --- | --- |
| `163d25617f9fe8ff9e96003b24d1dc30a9a6fe29` | `e2a365eb1dedaa6e88f1b9336a95bf3b2af894f0` | [150880799806](https://github.com/Prysline/town-kinki/actions/runs/49051307365/job/150880799806) 420行 | 12 / 2/2 |
| `7e675a6c0cb66861e97ac31060d38723da5d2763` (#362) | `c6310615c8d6edb5d3c87f9a0df4d7207f43fc3b` | [150880799833](https://github.com/Prysline/town-kinki/actions/runs/49051307365/job/150880799833) 421行 | 13 / 2/2 |
| `946aa36ea6158627b00ddbbb42e8cf14b7184335` (#363) | `dd994b8e25a24d9c4cf7153c76aa2e565db074c5` | [150880799616](https://github.com/Prysline/town-kinki/actions/runs/49051307365/job/150880799616) 421行 | 13 / 2/2 |
三段 completed/success，實際 checkout/tree、所有 pins 相等，pre/post clean、兩名稱同序連號，fail/cancelled/skipped/todo 均0。
房間：四帳真HTTP建屋、本人配置、訪客留言、匿名401、跨帳/跨城拒絕、早於五秒拒絕，合法再次發文實際 5053/5055/5054ms；公告權限、隱藏板拒絕刪、作者/屋主刪及重啟保留。卡牌：三帳、每段8輪自然RNG（四模式各兩帳），按照實際牌面、牌串及原契約驗算 delta、cash/receipt、共用桌、同碼帳號隔離、冷卻、同碼改內容拒絕、晚期receipt trigger故障回滾與重啟；不選擇勝負、不固定 RNG。
受控地圖/資金/故障，不是全自然經營、機率證明、真人、全部原版規則。三段2個契約共6次指定執行、24輪自然抽牌，不是6新功能。通知 [#362](https://github.com/Prysline/town-kinki/pull/362#issuecomment-7665987115) [#363](https://github.com/Prysline/town-kinki/pull/363#issuecomment-7665987720)。固定後繼版本不等同未知最新正式。
## #279 普通出售：固定後繼 3/3
固定 target `fb3a7d8a5f8540904e1b57162563b128e70c8f53` tree `f3b9e7cc6e3d5bce99addeae7ac699f8b3c8b5ff`；隔離 `6f9c9415db0039d8ca4dbf2d9ac97d783bd37e43` tree `16e1b7dab335479b087167d508919fabeec456b1`，driver `7d25c82090ba7c6a9733a82f9c42d11950cafc93`、workflow `6bf8b304011c935d2fa5fed78ca781e446269073`。
[run49033516201/job150822848454](https://github.com/Prysline/town-kinki/actions/runs/49033516201/job/150822848454) raw428行 completed/success、14pins相等、exact checkout/tree、pre/post clean、3/3四零。
V162兩項後繼相容：油取り紙正額600，真HTTP購買、晚期收據回滾、貨架不回補、重啟重送；零額雙身份指定秒1797114728000/read+30ms/receipt+36ms、可見列保留、實際隱藏目標移除及獨立回執。新增V165真Chrome1440物品頁、原生確認、單次POST、實際SQLite收據正額600。2既有契約後繼+1新Chrome，不重計#351原兩項、不等同3新功能。受控資金、貨架、同名及usage，不是自然取得、手機/所有跨帳UI或真人；A13.103 新sessionStorage reload契約不在此固定版本。通知 [#279](https://github.com/Prysline/town-kinki/pull/279#issuecomment-7663608538)。
## 邊界與追溯
正式 #364 合後雙原始1171/1171（Push49051012109/job150879834799、#1 PR49051016136/job150879847125）與合前雙同名同序、四零雙syntax；#364已閉環，不重計。歷史 AP05/U2a/U1 紅、自然低機率、長程、真人及其餘原稿UI/原功能缺證仍保留。#154 V166 [完整保存](https://github.com/Prysline/town-kinki/pull/154#issuecomment-7663676288) 及 V167 [成熟原始](https://github.com/Prysline/town-kinki/pull/154#issuecomment-7665986578)。
