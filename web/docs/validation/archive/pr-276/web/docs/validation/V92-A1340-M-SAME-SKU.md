# V92 — A13.40 / M 累積隔離同 SKU 真實 HTTP/Chrome 差分

僅驗證，禁止合併。正式基線 e3a79a71f1c82fedda92d810df666143ef09a352 / 9ad5d1fc9b070fcb70a873f0168cf8bdca9435b6。

- A13.40 `284d090e4b72bdd75d7fec28a5ec58832e01dd5a` / `23475b984839af7f264adf4bff46a0946d1d2cc0`
- M 累積隔離 `3686d8f7294b0ccab5fefee9229ec4238a09a2b9` / `c7152f717d54de2cae2c5579effd0f162b8083bc`
- 兩端原商品來源 `0e31ee558db6b450bb11d5029585e84e05484b95`、wholesale.mjs `d36d1fbd99dd147cf3d4093e32e7b6890011468d` 已以 GitHub blob 核對相同；runner 再驗證。
- 完整沿用 V88 generator `29058acdba04649188225215b7a6158d449aa037`、V24 原場景 `9808105e64f672a428d2b738d9f094d485eab9a6` 與原差分 `b581aa69ff134de768bec0e69dda68fe15c188c9`，不覆寫原測試。固定同日真 wholesale 生成、全 SKU / row hash、七節點比較、真 HTTP / Chrome / SQLite。原 V88 歷史結果不移作新 target 成果。

受控自動驗證，不是自然真人長程驗收；本次結果以 exact runner raw log 為準。未更動 runtime、其他窗、正式或原版分支。
