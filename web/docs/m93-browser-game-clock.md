# M93 前端共用遊戲時鐘
原正式基線 beb7059ffee4af00131962ba85a14debba439a4c。M1/M4/M5，共用前端投影；從 app.js 三行初始化及 render() 兩行同步抽離單一 closure，保留 browserGameNow 名稱與所有消費者、Date.now 動態讀取、初始化兩次讀取、nullish 回退與同步取值先後、Math.max(0, elapsed)、render 同步先於 updateTownTheme。不增加計時器、API、時間權威、DOM、遊戲規則或 DB 修改。now 參數只供模組單元測試，正式接線無注入。
既有 home-ui 靜態斷言改至真 module 並新增 import/唯一接線/sync-before-theme 斷言；其餘既有測試不改。新增三受控 clock 單元：初始化/倒退、快轉/零、nullish/獨立實例；既有 Chrome/time-theme/事件/快轉回歸仍必要。未本機執行，待雙必要 Actions。
A #165 於相鄰位置傳 browserGameNow 給券 UI 並於 render 附近新增接線，保留該介面；A 企業/家庭/資產不改。U #336 本身 CSS/視覺測試、V #351 doc 不改。#360 獨立候選，不先合併也不把它混入本切片。正式前移須精確同步、最新雙 raw 後才交付。
