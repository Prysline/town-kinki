# M2 食堂 HTTP 路由切片

固定 c18f56e8df68f3c8998c1ba7733500026e34424b / d462bbd51f94066499ff3c1e084d6fa4532ed47e。只搬 /api/meal/eat 原 handler；原 method/auth/onsen/character guards、原 clock 取樣、ensureDiningRotation→eatMeal/recoverEnergy→takeDiningStock→saveCharacter/commit→snapshot→sendJson 順序及 error 映射不改。mutateCharacter、snapshot、遊戲規則、SQLite schema、菜單 RNG 不改。新增受控真 HTTP/SQLite 故障注入，角色儲存故障驗證庫存與角色全回滾、重試及冷卻。原單機/多人、原版來源、兩家共用庫存、跨日/重啟、HTTP 斷言保留。A #165 server hunks 不在食堂路由，仍有 import/共同檔整合風險。與 M1 分開，雙CI待核，不合併。
