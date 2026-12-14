# M48 角色核心第一切片：資料轉換與顯示

固定基線 ef6bb72e11a28428162ebd6f949ec14b3ad1b3ee / 464e6ad38d72dab866ccc875ad117becdbcc3ae2。M47 只收束第一階段設施模組化；整體結案依使用者修正撤回，32 已正式交付保持。

- src/character-row.mjs：原 characterFromRow 完整函式搬移並 export。非舊 CGI 匯入；無 DB、clock、RNG、交易。原 null、JSON.parse、欄位順序、型別、kpoint 與錯誤均保留。get/save/addCharacter、mutateCharacter、snapshot、初始化及 SQL 留原處。
- public/modules/character-view.js：原能力分組及 renderAbilities 顯示本體、固定摘要文字與能量條本體。app 保持 wrappers、全域 state、labels、money、DOM lookup、原 visibility、scroll/resize、render 順序，不改 HTML/CSS、UI 設計或資料權威。
- 逆向恢復 app/server 全文逐字一致；搬移函式本體逐字核對（export/參數注入及摘要 visibility 留原 wrapper 除外）。原 home-ui 斷言轉到實際來源，保留 wrapper 與新增 wiring 斷言。新增三個頂層單元測試（完整 row、能力 DOM stub、固定摘要），保留原全部 HTTP/SQLite/Chrome。DOM stub 非真 Chrome/真人。
- A #153/#165/#279、U #297 實際差分不改此角色本體區域；共享入口需同步保留兩邊契約。不碰普通出售、物品、企業家庭、建角、角色交易與 snapshot。下一切片角色讀寫/建立、居民摘要、角色操作/HTTP，再逐步物品及共用核心。
- 候選與正式 CI 待實際核證，未合併前回滾為不合併，合後 revert 本切片，不回退其他窗，不改 schema 或存檔。
