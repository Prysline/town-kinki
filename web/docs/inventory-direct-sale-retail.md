# A13.48 普通持有物出售：百貨持有列估價橋接

固定前一候選 881b794fe44d5fe89bf49d3fe8250bc83fb2a90c。原版規則沿用 inventory-direct-sale-source.mjs；此批不增加公開 HTTP 或交易。

- retail.mjs L301–355：實際購物儲存 f31（成交金額／耐久），續購重算加權 f31；不使用 f17、目錄價格、轉售來源價。
- inventory-life.mjs L8–59：本人持有列按 source_line，已使用次數與 last_used_at_ms 取 SQLite usage overlay；日制仍以購入日起算。保留原版秒級差分，Web 估價另外不早於既有毫秒冷卻。
- 僅核證百貨來源 __web_retail__ 的讀取切片；先排除健康保險、信用卡、未寄禮、原版唯讀及其他待核來源。不表示原版禁止信用卡出售，也不等於其他來源不能出售。
- itemId 為 SQLite 不重用主鍵，與 sourceLine 同時回傳；尚未建立交易回執或原版有序跨來源選擇，不得直接將此投影當成公開可售清單。
- 新測試使用實際原版目錄、真 buyRetailItem、SQLite 本人與他人、f31、購入等待、受控使用 overlay、日制有效期、唯讀及特殊來源拒絕；不是 HTTP/Chrome 或真人。CI 未執行前不宣稱通過。
- 後續核證其他來源、同名順序與不可售來源的阻擋語義，接交易內銀行 actor hook、afterSave、回執、現金與物品原子更新、故障重啟及 HTTP/UI/Chrome。不以此切片宣稱一般持有物完整可玩。

## A13.50 玩家商店來源補件

- 固定上一候選 8210430f270f63335e68f7e8e52995e7afb93b32。原版 command.pl L2023–2027 同城回饋、L2157–2167 初次購入 f31 以成交額減回饋除以耐久，對應 player-store.mjs 的 netCost 與 ownedFields[31]。實際 buyPlayerStore 取得 __web_store__ 持有列；估價沿用同一讀取投影，保留舊 retail-only export 契約。兩來源清冊仍不能作跨來源原版有序選擇或公開可售清單。
- 新測試以既有住宅商店 fixture 真實兩買家結帳、同城回饋與無回饋、實際 f31、本人 itemId/sourceLine、60 秒等待、受控 usage overlay、毫秒冷卻、唯讀及異常價格拒絕。未有新 CI 前不宣稱通過。
- 來源警示：command.pl 的續購段 L2084–2091 在計算 tanka 前明寫 $tanka = 0；現 Web retail/player-store 續購使用舊 f31 加權。此次只讀取 Web 實際已保存 f31，不宣稱續購入價本身已與 Perl 等價，不改購買或回饋規則；需獨立重現 Perl 續購與既有測試，再決定具體相容修正。
- 釣獲可能保存空白 f31；合成、禮物、回收等來源仍須分別查證，不默認零價；原版唯讀、保險、信用卡、未寄禮仍排除。未新增出售交易、HTTP/UI 或銀行 hook。

## A13.50.1 有序候選與來源補核
- 新增內部 read-only resolvePurchasedDirectSaleCandidate，呼叫端必須提供同一帳號的完整有序持有列（含未核／不可售來源），檢查明確 itemId + sourceLine、同名／類別、軟等待後續掃描、硬冷卻阻擋、未核或無正額列阻擋及選中列不符拒絕，不自動替換成另一件。尚未公開交易或 UI。
- 真實玩家商店與百貨同名購入測試同時證明 sourceLine 分區不等於購入時間順序；故 helper 不自行排序，既有 heldInventoryRows 排序只作本次受控案例，正式整合前須確認跨來源原版順序並接入完整權威，不宣稱已核跨來源時間順序。
- 保持原版唯讀及健康保險獨立權威；依現有 legacy-credit.mjs 的 effect='クレジット' 判定，四種信用卡均維持出售暫排除。新增真實購入四卡測試。
- 加入原版 command.pl L2084–2091 完整續購入價片段 Perl 執行測試，固定有無回饋、舊價非零與舊價零，單獨核證原版 tanka 歸零；不把測試當作已修復 Web 加權公式。兩者需要再核完整 33 欄序列及續購日／回行為後修真正差異。
- 新測試尚未取得原始 CI；受控 fixture 非真人、非正式出售。

## A13.50.2 回收購入來源
- 原版 recycle.cgi L148–163 從回收列取完整 f31、非食物轉為リサイクル、購入時間重設、支付 f31 × 耐久後原欄位入庫；L409–425 回收賣方達20萬上限時重算八成單價。現 Web recycle.mjs::sellToRecycle / buyFromRecycle 保存同一持有列 f31，故讀取 allowlist 新增 __web_recycle__。未改回收店交易、30分鐘／日制滿一日／20萬元上限及貨架契約。
- 新測試從受控合法 Web 持有列（舊 recycle fixture）走真實 sellToRecycle 與 buyFromRecycle，原價50萬、賣方20萬、買方16萬、f31=32000、一般估價60秒等待，回收店在同時間仍拒絕；本人 itemId/sourceLine、資產/回執無新變更。不是玩家直接出售、不是原版自然經營或 HTTP/Chrome。
- 一般估價亦明確排除名稱クーポン，不覆蓋實體優惠券專用出售。收到禮品 Web 路徑會把 f31 歸零，釣獲空白 f31 等其他來源仍須原版逐項核對，不能把零／空白當成任意正額出售。


## A13.51 完整續購列來源補核（CI 待證）
- 原版 command.pl L1995–2001 依 mono.cgi 既有行序讀入；L2040–2106 續購逐列原地重建並保留行序，初次購入 L2157–2176 append；recycle.cgi L155–163 同樣讀原持有列再 append。此三路原版資料皆無來源分區排序。Web inventory-life.mjs L39–55 按 source_line，而來源分區不同，故不可直接宣稱原版順序已移植；後續仍須核所有取得/匯入與刪除契約，尤其匯入原版列的唯讀權威。
- 新增完整原版既有列購買 loop + town_lib.pl L331–340 真實 33 欄解碼/編碼的 Perl 差分證據候選：前後無關列、回制、日制、回饋有無、f30/f31/所有其他欄位、行序與扣款。日制多組續購另有原版餘數採總新增耐久的差異（舊9日、過2日、新8日兩組：原版19日，Web簡單相加15日）。原版 f31 歸零後重算，Web 兩購入路徑仍以舊價加權；此批不修改購買公式、不減弱既有測試。
- Perl 測試尚待 Actions 原始核證；非完整 CGI 登入/檔案交易、非真人。普通出售仍無交易/HTTP/UI；不得將候選當已修復。

## A13.52 普通續購修正候選（新 CI 待證）
- A13.51 a0234c858033d94f377e8ffd8d5b4a18af8934fb 的原始 Push 47202002645/job 144595890675、PR 47202021898/job 144595958524 均 1031/1031，TAP 512/513 實際核證 Perl 價格及完整 33 欄迴圈；既有 Web 加權 TAP 506 同時通過，證明真正差分。
- 原版 command.pl L2055–2091：普通回制續購使用剩餘＋新增；日制使用 floor(remaining/perUnit)*perUnit + added + remaining%added；f31 歸零後以本次成交淨額除新耐久。兩個 Web 真購買入口採共用日／回耐久函式，普通 f31 不再混入舊價；住宅玩家商店保留原同城回饋。原有 Web 五份安全上限仍作用於實際新耐久；原版日制 precheck 與該上限仍有差異，未宣稱其等價。健康保險獨立期限與信用卡既有特殊續購保持原狀，此批不擴大特殊商品出售。
- 原 Web 加權斷言修正為原版精確淨額並明確拒絕舊加權；保留原 itemId/sourceLine、冷卻、使用歷史、所有交易斷言。新增真百貨、真住宅商店五日書籍兩組續購測試（10日過2日再買10日 → 23日非18日），完整其他33欄、價格、現金、店主銀行、重送；完整 Perl oracle 新增對應兩組測試。未執行本提交的新 CI，不冒稱通過。
- 未改來源順序、已保存歷史 f31、匯入唯讀、回收/優惠券/保險權威或信用卡暫排除。普通出售交易、回執、銀行 actor hook、稅基、afterSave、HTTP/UI/Chrome、故障回滾及保存重啟仍未完成。

## A13.53 普通日制原版組數限制修正候選
- 155bb16d 與 b837d016 各自 Push/PR 原始雙1033/1033、零非pass，證實兩真購買入口續購價/耐久及33欄差分；仍非公開普通出售。
- 再實讀 command.pl L1985–2106、2107–2310：單次數量選項1～5；日制原版拒絕條件是既有 floor(remaining/perUnit) + (remaining%added != 0) >= 5，不是購入後總量；回制以購入後組數判定。原版後續庫存與寫檔沒有額外日制總量限制。本次僅修普通持有列日制 precheck，保留單次數量、庫存、現金、本人、既有同來源選擇、保險與信用卡特殊契約。五日書籍原有20日、過1日、再購入10日，原版34日，下一次購入拒絕。不能因平衡考量任意截斷到25日。
- 新原版 Perl precheck 差分（含合法超五份、原版拒絕、回制），完整33欄 oracle追加同案例；兩真購買入口增加資產/庫存/回執拒絕不變測試。新提交未取得CI，不宣稱通過。普通出售行序、其他合法取得、交易與銀行hook等仍未完成。

## A13.53.1 行序與其他取得來源補核（來源片段測試，待CI）
- 原版 basic.cgi::item L2110–2152 先按 f0、f9 將收到的食料品／ファ禮品改類，收到禮品按f21升序，其餘依f0字串排序，L2200–2223 清掃過期日與冷卻結束的耗盡列，L2348–2368 將重建清單（裝備unshift）真正寫回 mono.cgi；不只是顯示排序。普通相同name/category的相對順序與收到禮品排序必須分別驗證，不能以sourceLine或全域itemId購入序直接取代完整原版行序。
- 裝備：basic.cgi::item L2138/2352 收集原列再逐一unshift，battle.cgi L531–541 將7欄舊裝備unshift。basic.cgi::item_do L2408–2410 判定的是 $aitm_hiretu，非當前 syouhin_sprit 解出的 $syo_syubetu；town_lib.pl L331–340 不賦值前者。新增原始片段受控證據分別以空／預設裝備值證明變數依賴，不宣稱完整CGI可達該異常或照搬錯誤。Web equipment.mjs::equipment_items為獨立權威，不能將7欄裝備偽裝成普通33欄出售。
- 新Perl測試執行原版分類、排序、原版寫回前清掃guard、33欄解碼編碼、裝備前置；含同名普通兩列、收到禮品耐久排序、食品類別轉換、過期日/耗盡/冷卻、原7欄裝備逆序前置。非完整HTML/CGI檔案交易，也未實作Web持久行序。
- 原版 command.pl L2940–3029 寄禮：寄方減耐久/刪除，收方普通禮物append、f31明寫0、優惠券合併例外；Web gift-shop.mjs L274–285 亦明寫f31=0，保留0價而非假造正價。gifutoya.cgi L222–243 全量轉贈原位更新、部分拆分append。
- sea.cgi L195–232 釣獲同名原位累加，新增append且保留獎品原f31（魚多為空白）；Web fishing.mjs L184–207同樣保留，L272–278人工購餌為另一條正價取得，不能以__web_fishing__一概認定可售或不可售；釣魚市場seri另有獨立隨機價。gouseiya.cgi L230–356 依名稱首列消耗材料、同名成品原位、初成品append並保留目錄f31；Web crafting.mjs L177–202 同類持有保存。coupon.cgi L134–171 扣券後獎品append，保留獎品原f31；Web coupon-redemption.mjs L122–132同樣保存。尚須逐個真取得及目錄價證據後擴allowlist。
- otakara.cgi L230–335 寶箱原f31取獎品f17/耐久（非箱門票），續購使用原舊tanka加權，**並非command.pl普通購買歸零**；原日制亦直接累加原耐久且不重置f30，與Web arcade-treasure.mjs L230–251使用剩餘天數及重置日期可能差異，需獨立核真。勿將普通續購修正覆蓋寶箱。town_lib.pl L2018–2050 item_get 同名原位、初次append並保存原tanka；其餘事件/大阪/鬥技場仍需核個別實際來源。
- 本批只增加原版執行證據與來源清冊，不引入新的公開出售交易或對未核來源任意正價、不改匯入唯讀及其他工作窗契約。

 
## A13.54 寶箱合法來源候選（新 CI 待核）
- 實讀原版 otakara.cgi::buy_otakara L230–335、dat_dir/otakara.cgi 全110筆、Web arcade-treasure.mjs。唯一日制獎品是金箱與特殊箱最後一項「究極の純プラチナカー」，效果万能,；原版 int(rand($#array)) 排除末項，其他可抽獎品全回制。因此原版日制累加原耐久/不重設f30與Web現行日制分支的文字差分保留為不可達分支證據，不冒稱玩家可達缺陷，不改原版機率、獎池或寶箱runtime。
- 新增普通估價 allowlist 的 __web_treasure__，限回制及無直接效果的原始入庫獎品，仍需本人、完整33欄、合法f31、冷卻及正額選擇。真特殊箱「豪華クルージング」獎品標價5000萬、箱費50萬、耐久3、f31=16666666；續抽沿原價加權而非普通買入tanka歸零。新測試走真openTreasure、實際固定可抽索引、原版完整既有列/新列寫入片段與33欄decoder/encoder，對照新購與續抽、原始購入日、本人、等待、回執、資產及唯一日制末項拒絕。既有Web空白最後使用欄正規化0明列，不視作價格差分。
- 此次未新增持久行序、普通出售交易、HTTP/UI/銀行hook或放寬信用卡、保險、實體券、匯入唯讀等限制。新測試未經原始Actions核證，非真人或正式普通出售。

 
## A13.54.1 販售1購餌／漁獲／合成／兌換價格邊界（新 CI 待核）
- 原版 hanbai1.cgi::buy_syouhin_1 L235–280、L328–337：販售1四種合法餌料初購以成交價除耐久，續購依舊價及新增價加權；cashback_flag 在該CGI僅引用、town_ini.cgi/town_lib.pl 無同名賦值。原始商品四種價格均可整除各自耐久（100/1、500/5、1000/5、5000/5），現 Web 真買餌首購及同原價續購的已存 f31 相符。新候選 allowlist 只承認 __web_fishing__ 中餌、回制、無效果；不把所有釣魚來源視為可出售。測試執行兩段原版 Perl 公式、四種真買餌/續購/重送、本人、等待及現金，不宣稱已修所有歷史異常餌價或完整CGI付款分支。
- sea.cgi 四組各三種真正可釣魚共12種 f31 全空；真釣獲小魚不提供普通估價，原市場 seri 真出售仍有效且價51的受控案例保留。dat_dir/gousei.cgi 12筆合成、dat_dir/coupon.cgi 30筆兌換均無正額f31；真合成アイスコーヒー f17=200/f31=0，真兌換４次元福袋 f17=10000/f31空白，不能假造價格。新增測試保持原成品／獎品來源，不變更合成、兌換或漁市場交易。
- 本次仍未完成原版持久行序權威；不將讀取估價直接當可出售入口，不改健康保險、信用卡、匯入唯讀、實體券與回收店契約。全部新測試待原始Actions。


## A13.55 持久普通列行序基礎（候選，未接 item 寫回）
- 重讀 basic.cgi::item L2110–2223、L2348–2368 及 item_do L2395–2445、L2580–2650。原版將有序列真正寫回；收到禮品按 f21、其餘按原 f0 排序，分類轉換使用原迴圈中的 $data 與 $myitem_hairetu 不可混為同一值，裝備7欄另置。此批不將 snapshot 當原版 item 操作，也不假設 item_do 的 $aitm_hiretu 可達性。
- legacy_mono_order 僅保存既有普通33欄列的 item_id→position，無物品/價格/耐久複本。真 Web 新增列由同一 SQLite INSERT 交易內 trigger 依本人完整既知序列 append；續購原位不動，刪除同步去除位置。既有無證據資料無 backfill；舊資料存在時新列不捏造行序；孤立且 sourceLine 單調的原版匯入才記已知檔案行序，混合匯入無跨來源排序證據。讀取完整已知序列或 null，不以全域 itemId、來源分區、snapshot 清單替代。
- 新測試含遷移舊列保持未知、本人分區、交易回滾、原位更新、SQLite 重開、刪除後 append、真玩家商店再真百貨取得、孤立／混合原版匯入。原有查詢及候選估價不變，未接實際原版分類排序/清掃寫回，未把新增表當完整出售選擇權威。後續尚須查所有取得/搬移路徑、實際 item 動作、原版分類與耐久排序、equipment 分界、交易/HTTP/UI/銀行hook/故障測試。此提交尚待 GitHub Actions 原始核證。

## A13.55.1 取得來源行序保守邊界
- 將 append trigger 限於已讀原版 append／原位更新契約的百貨、住宅商店、回收、禮品、釣場、合成、兌換、寶箱八個來源 namespace；其他 Web 事件與隔離物品暫不主張有已知行序，先留未知，非判定原版不可取得。對所有匯入列先清除可能由保留字外形觸發的位置，僅採孤立且原檔順序完整的明示 sourceLine；不改其原33欄或既有唯讀契約。新增未知 Web 來源阻擋後續推定測試；新 CI 待證。此為 append 基礎非 item 排序寫回完成。

## A13.55.2 中間候選保存相容性
- A13.55 中間版本可能已在受控候選 SQLite 建立較寬的 prefix trigger；A13.55.1 的 CREATE IF NOT EXISTS 不會取代該既有 trigger。補上依 sqlite_master 實際舊 SQL 判定、SAVEPOINT 內刪舊 trigger 與未核 namespace 位置資料、建立收窄 trigger；不刪持有物、不回填、不改正確已知位置。新增重現舊 trigger 的受控遷移測試。正式未曾收錄 A13.55，這是候選保存相容性補件，不宣稱正式缺陷；CI 未核。

## A13.56 原版 item 行序計畫與限定實際寫回
- 依 basic.cgi L2120–2151、2214–2222 實作完整既知普通列的排序／清掃計畫，收到禮品按目前 f21、其餘以原版分類字串順序及穩定同類相對序；食料品先於ファ分類轉換，日制到期與耗盡嚴格小於秒邊界。裝備7欄不混入，無效欄位及未知資料拒絕。與既有 Perl 原版片段實際輸出新增對照，並保留原始斷言。
- 新增顯式 SQLite sort-only 寫回，僅對完整已知且八核證 Web 來源、無分類轉換／清掃需求的普通列，在 SAVEPOINT 內更新本人位置；不變更物品資料、不碰原版唯讀匯入、無快照副作用。分類轉換／清掃需求明確拒絕，待合法 item 操作接線、禮品語義、用物 overlay／歷史、保險權威及實際刪除契約確認後完成。此切片非普通出售公開交易；新測試待 Actions 核證。


### A13.57 限定受贈食品分類持久寫回候選
在 A13.56 的完整已知普通行序與明確呼叫限制內，新增 `persistLegacyMonoGiftClassificationAndSort`：只允許真實寄送來源 `__web_gift__`、回制、f31=0、精確食品／速食標記且原分類為收到禮品的列依原版 item 分類寫回 f0 與索引，並與行序同一 SAVEPOINT。原始匯入、未知來源、清掃及其他轉換仍拒絕；舊 sort-only 入口仍拒絕分類。使用共用 item use 實作辨識已轉回食品的合法寄送列，不更動價格、效果、身份、其他原欄位、歷史或用餐冷卻。新受控測試以真實 convertToGift/sendGift 交易取得三類食品，核對分類、同類順序、容量、身份、回滾、實際食用及重送。尚非公開 item HTTP/UI 入口、物理清掃或普通出售交易；原始 GitHub Actions 尚待核證，非正式玩家驗收。

### A13.58 禮品流水號及已提交回執身份切片
實讀 gift-shop 的現有 MAX(持有物) 分配與全數寄送 DELETE，以及 gift_events 的 sender/input、convert/result、send/recipient/result 與 legacy_item_use_history。新禮品分配仍在現行 BEGIN IMMEDIATE 內，只將上述同本人已提交的歷史行號納入 MAX，不回填或改寫回執，不另設持有物權威，不改耐久、費用、原始行序。新增受控回歸以真實 convert/send/再轉贈令收件者背包清空，再收第二份，確認舊行號不重用、舊回執仍可原樣重送且不能改指新行號、寄件信寫入故障全部回滾。這是禮品分配路徑的限定修復，非全來源身份解決；其他來源與其歷史引用、既有已重用行號、刪帳後消失的跨帳歷史、未具回執的已刪列、公開 item、清掃及普通出售仍待處理。未取得新 CI 前不宣稱回歸通過。


- 優惠券兌換身份限定補件：`coupon_redemptions` 原已有本人 `(user_id,source_line)` 唯一契約，但分配原只看目前持有物。兌換仍在原 BEGIN IMMEDIATE 內，分配另看本人既有兌換回執與使用歷史；不改已提交回執、原始獎品欄位、券點/原版行序或持有物權威。受控刪列 fixture 用以核本人已清空獎品再兌換、舊回執重送、新身份、另一角色及故障回滾，不是合法公開清掃。其他來源與跨來源身份保留仍待完整契約，未接出售。原始 CI 待核。 

### A13.62 合成成品限定身份補件（新 CI 待核）

- 原版 gouseiya.cgi L230–356：材料消耗、同名成品原位更新、初次成品 append，承繼既有來源核證。Web craftItem 的新成品原只取本人現有持有列 MAX，既有 crafting_transactions 與 legacy_item_use_history 保存獨立歷史身份。現有 BEGIN IMMEDIATE 內的新成品分配額外納入本人兩種歷史；同成品原位續合、材料扣除、原始欄位及原版行序不變。不新增持有物權威，不改舊回執。
- 新回歸走真合成、受控刪除已提交成品（不是公開清掃）、舊回執重送、新 itemId/sourceLine、本人／他人高行號歷史 fixture、真他人合成及故障回滾；使用歷史 fixture 不冒稱真 item use。仍須核跨來源身份、未具回執刪除、保存重啟與合法 item 操作。未啟用物理清掃或普通出售交易。
- V113 7421856561：原版合法同名同類 sale form 可在精確秒界線命中隱藏零耐久首列，實際收入 0 並只移除首列。來源 form projection 與 raw 掃描須分離；這不是僅偽造 POST 可達，也不授權解除 Web 零價或指定身份保護。保留原封 item_do 編譯紅及唯一語法適配證據。

### A13.63 寶箱取得限定身份補件（新 CI 待核）

- 寶箱既有 arcade_treasure_rounds.inventory_source_line 回執持久存在，新獎品原只看現有持有列 MAX。於原 BEGIN IMMEDIATE 中額外納入本人寶箱回執及使用歷史；原位續抽、獎池、費用、原始欄位、行序及舊回執不改。
- 新受控測試以原版來源及真開箱、人工刪列（非公開清掃）、舊回執重送、新 itemId/sourceLine、本人及他人使用歷史 fixture、真他人開箱與故障回滾驗證；使用歷史 fixture 不等於真使用。仍未核全來源身份、未具回執刪除、合法 item、保存重啟及普通出售，未啟用清掃或現金交易。

### A13.63.1 釣魚取得限定身份補件（新 CI 待核）

- 既有 fishing_transactions.source_line 保存 cast/sell 輸入，buy 的 result_json.sourceLine、cast 的 result_json.catchSourceLine 分別保存取得的輸出。新列分配在原 BEGIN IMMEDIATE 內納入本人這三類歷史及使用歷史，不改已提交回執、既有續購原位、魚餌/漁獲原始欄位、價格、冷卻、RNG 或行序。
- 受控真買餌、真釣獲、既有市場競價、人工刪列及重送分開檢驗；測試人工刪列不等於公開清掃、使用歷史為 fixture。新增失敗回滾庫存/現金/持有物/回執及本人隔離，不啟用普通出售；仍不宣稱跨來源全部身份已完整。

### A13.64 回收店限定身份補件（新 CI 待核）

- 回收店既有 sell 真正刪除原持有列，recycle_transactions.source_line 及 recycle_listings.seller_user_id/source_line 保留本人歷史；新買入仍在原 BEGIN IMMEDIATE 中分配，額外納入本人上述歷史及使用歷史，不改 30 分鐘/日制/回收上限/共用貨架或原價，不改舊回執或原版行序。
- 新受控回歸以原始商品 fixture、真回收出售→買入→本人再出售→再買入的合法刪列驗證身份，不用人工刪除該買入列；核舊買賣重送、他人高行號貨架及使用歷史隔離、故障回滾。使用歷史為 fixture，非真 item use。仍非全來源身份或普通出售完成，不開放普通清掃/金錢。

### A13.64.1 前向身份保留 metadata（候選，尚未改分配器）

- 固定 efb59739/tree6ee4cc4e：完整 84 個 web/src/**/*.mjs 字面掃描。現有物品權威仍為 legacy_inventory_items；legacy_item_usage 是現有耐久 overlay；legacy_mono_order 是已證明原版行序 metadata。新增 legacy_inventory_identity 只保留每帳號曾見合法正安全整數行號上界，不含名稱、類別、耐久、價格、行序或第二物品資料。
- 初始化只依現存列保留已知值；INSERT、身份欄 UPDATE 同一原交易更新上界，DELETE 不降低，整體回滾及帳號生命週期沿原 FK。此階段**不改任何來源分配器**，未從已提交回執補齊歷史、不能恢復已消失的舊身份，也不保證所有來源已無重用。保留未核來源 order=null；不得以 max_seen_line 替代原版排序。新受控測試核舊 DB 現存列遷移、未知來源仍無行序、刪列、跨帳、回滾、重啟、刪帳 FK；不開放物理清掃或現金交易。
- 剩餘引用：住宅店 buyer 的 output/card 與 seller cascade；百貨/自販機 purchaseId namespace 與 card；B league/Osaka result_json.reward.sourceLine、Osaka 隔離原位遷移；event38/40 character_events.effects_json 內 items[].sourceLine；gift_events 交叉帳、recycle、fishing、crafting、coupon、treasure、road_travel、usage history；另核 #165 resale/physical_coupon_sales/family gift/food 的新 writers。須以實際歷史結構及來源契約補核，不能宣稱字面掃描已完整語義審查或資料已恢復。

### A13.64.2 住宅商店買入身份接線（新 CI 待核）

- 原玩家商店交易內新列分配保留本人現存、本人為買方的 output/card 歷史、本人使用歷史及已見身份 metadata；seller 不作買方身份歸屬。只調整新列身份，不改合併、價格、折扣、稅基、銀行、原版行序。
- 回歸使用真住宅商店買入→合法回收出售刪列，舊購買重送、歷史買方 output/card/usage 高值 fixture、他人隔離、店主刪帳觸發真 sale FK cascade（測試 character FK 先手動移除）、另一店主新店買入、交易故障回滾及 FK。未恢復已消失舊回執，也不宣稱全部跨來源歷史或普通清掃已安全。

### A13.65 舊回執身份保留與啟動遷移（候選）

- 在正式 server 既有全部 receipt schema 初始化／升級後，原子保留現存有效已提交行號：一般使用、百貨 output/card、住宅店買方 output/card、禮品 sender/input/convert output、收件數字引用、兌換、合成、寶箱、釣魚 scalar 及 buy/cast JSON、回收 actor/listing seller、公路車輛、B聯賽／大阪 reward、事件 item/extraItem/三種明示陣列。只依明示字段，不遞迴搜尋 JSON 整數、不以 money/gear/global purchase ID 當持有物身份；無效 JSON 不恢復未知歷史。已消失回執不可由此重建。
- gift recipient_user_id 無 FK，users id 可重用；只保守保留仍可被舊收據引用的數字命名空間，不推定歷史帳號同一人、不建立不存在帳號、不改權限或收據。讀取 watermark 時也查仍存 send recipient 引用，避免啟動後新建同數字帳號重用該行號；真正持有物仍是原表。跨帳對手刪除後已保留的 metadata 不下降；本人刪帳仍 FK 清除。
- 真各表 schema 的舊存檔 fixture 分帳號逐字段核證、原收據不變、無憑空物品/行序、故障回滾、重開、跨帳 FK cascade、數字引用重用、無效 JSON/非數字/非安全行號。此批不改其他分配器、原始順序、匯入契約或開放清掃/現金；尚待新 CI，非玩家驗收。

### A13.65.1 原版取得行序完整函式 oracle（準備候選）

- 直接抽取 event.pl 的 get_itm/get_itm2、battle.cgi 的 otosi_item、obatyan.cgi 的 get_itm、town_lib.pl 的 item_get 與實際 syouhin_sprit/syouhin_temp，受控固定時間及獨立暫存 mono.cgi，不修改凍結原版；五種來源分別驗證同名同類兩列（含原零耐久）全原位累加、不同類同名不動、前後原列不動、無匹配 append 的33欄及全25原始列即使匹配仍拒絕。此為原版文件操作 oracle，不是完整 CGI 登入或玩家自然機率。
- Web 事件目前以 heldInventoryRows/usage、鬥技場/大阪限制自身 origin 且 find 首筆，MB 空單位與大阪隔離契約仍保留。須新 CI 原始實證及後續真 Web 取得差分，不先放寬已核行序、分類、清掃或價格權威。


### A13.66 優惠券分配接入本人跨來源身份保留（候選，待原始 CI）

- A13.65 migration 216aced6 與 c8c205b0 的 Push/PR 原始雙 1082/1082 已重新核證。兌換新列在原 BEGIN IMMEDIATE 中合併本人現存／兌換／使用歷史與 legacyInventorySeenLine；不改券點、獎品原始欄、既有回執、排序或持有物權威。
- 新回歸從受控既有高行號百貨列走真禮品轉換／全數寄送刪列，跨來源再真兌換，驗本人與對方高行號隔離、SQLite 重開、回執重送及故障時券點、持有物、身份上界一起回滾。既有購入列為 fixture，非真百貨購入或真人流程。僅優惠券分配器接線，不宣稱所有來源、普通出售或清掃完成。

### A13.67 禮品分配接入跨來源身份保留（候選）

- 保留 gifutoya.cgi L222–243 全量原位／拆分追加、command.pl L2940–3029 收方追加與 f31=0 的既有來源契約。本次僅讓 gift-shop.mjs 的 nextLine 在原 BEGIN IMMEDIATE 中合併 legacyInventorySeenLine 與原本人現存／寄件／收件／使用歷史；不改費用、耐久、原價、原版行序、回執、所有權或全量轉換原位。
- 受控既有跨來源已刪列 fixture，實際部分轉換及全數寄送，驗兩帳號各自上界、第三人隔離、故障注入回滾、重開與回執重送；並非公開清掃或真人。仍未完成其他來源分配器、原版行序寫回、普通出售交易與正式 HTTP/UI。新 CI 待核。

### A13.68 合成新列接入跨來源身份保留（候選）

- 保留原合成配方、材料扣減、成品原位堆疊、原 8000000 起始命名空間、本人既有合成／使用歷史及 f31 零價契約；僅在既有交易內的新列分配合併 legacyInventorySeenLine，非原版 mono 行序。
- 受控跨來源已刪列與兩帳號隔離，真合成、回執故障回滾、重開及重送的新增回歸；尚待 Actions 原始核證，非真人或已完成普通出售。

### A13.69 寶箱新列跨來源身份接線（候選）

- 保留 A13.63 的本人寶箱回執／使用歷史、3000000 起始值與原交易，將新列額外納入 legacyInventorySeenLine；不改獎池、費用、原位續抽、耐久、來源價或原版 mono 行序。受控跨來源已刪列 fixture、真開箱及原位續抽、兩帳隔離、回執故障回滾、SQLite 重開與舊請求重送；未開放普通出售或物理清掃，尚待新原始 CI。

### A13.70 釣魚跨來源身份接線（候選）

- 保留 A13.63.1 買餌 output、cast/sell input、cast catch output 與本人使用歷史，以及 7000000 起始值；僅於原交易內新列分配納入 legacyInventorySeenLine，買餌及漁獲共用同一 allocator。原位續購、魚餌消耗、RNG 原序、冷卻、競價、原 f31（買餌原價／漁獲空價）不變。受控兩帳號已刪跨來源列、買餌與出釣間另來源刪列、實際買餌/釣獲/競價、故障全交易回滾、重開與三回執重送；不將身份當原版行序，不開放普通出售或清掃。新原始 CI 待核。

### A13.71 回收跨來源身份接線（候選）

- A13.64 已保留回收買賣流水、賣方貨架及本人使用歷史；買方新列在原交易內加 legacyInventorySeenLine，保留4000000起始值、30分鐘、200000上限、80%二手價分支、原f31與分類、原子貨架/現金/刪列/回執。受控跨來源已刪列及第三人高水位、真回收買賣與再售再買、回執故障全表回滾、重開及重送。非普通出售、非原版行序、非真人驗收；新CI待核。

### A13.71 事件38／40跨來源身份接線（候選）

- 原 grantEventPrize 新列分配納入 legacyInventorySeenLine，保留8000000起始、原事件交易、原33欄（含零與空欄）、容量先拒絕及現有全部同名合併、原RNG、#40扣500、每日標記及歷史。受控兩帳號已刪列、真38/40事件兩次故障全表回滾、兩種新獎品及原位累加、重開同日不重抽。非真正玩家自然隨機命中，未更改原版行序或清掃；新CI待核。

### A13.71 B聯賽與大阪跨來源身份接線（候選）

- 真戰鬥獎品新列分配納入 legacyInventorySeenLine，保留9000000/10000000起始值、原戰鬥、原始/核准修正的獎品欄位、空白耐久單位、同名累加、容量判定、冷卻及回執。受控已刪列、高水位隔離、實際戰鬥原交易回滾、獎品重新分配及重啟重送；不改戰鬥公式、來源價格、原版行序或公開清掃。新CI待核。

### A13.72 百貨／自販機共用新身份分配（候選）

- 兩來源沿用 buyRetailItem 的既有 BEGIN IMMEDIATE；新列取原 1000000+purchaseId floor、本人現存、retail receipt 實際 source_line／bank card_source_line、使用歷史與跨來源 legacyInventorySeenLine 上界。purchaseId 保持原收據主鍵，不再作新物品身份等式；原位續購保留 source_line、id、冷卻、原33欄與原 f31 契約。舊收據不改寫；listRetailPurchases、road-travel 依本人實際 source_line/原來源欄，非 purchaseId 推算。正式 startup 原 receipt reservation 保留。
- 受控兩帳號已刪跨來源列、舊收據/使用歷史、真百貨與自販機購買、原位續購、兩來源故障全表回滾、重開及重送。既有住宅店後百貨的低 namespace 反例明確改為歷史受控 fixture（先斷言當前真兩來源身份及 append order，再構造舊 namespace；所有原拒絕、等待及冷卻斷言保留）。非公開清掃／真人、不是完整原版行序或普通出售交易。新 CI 待核。

### A13.73 原版物品頁顯式物理清掃候選

- basic.cgi::item L2214–2222 日制到期及回制冷卻嚴格小於判定；沿用既有完整原序規劃及受贈食品分類，新增顯式 transaction-compatible item-view writeback。對已核 ordinary retail/store 來源的到期／耗盡列真刪除，usage/order cascade，保留原購物/使用歷史及身份保留；不動現金或庫存，不作被動 GET hook。
- 刪除範圍刻意限已核普通購入，特殊資產、禮品、未知／不完整原序、欄位不一致或既有Web毫秒冷卻仍生效均拒絕整份寫回；不得擴稱所有來源物理清掃。真百貨購買、受控使用與時間、原邊界、故障全表回滾、重開/重送/新身份及跨帳隔離回歸待 Actions。下一步其他來源生命週期、實際 actor/ACL/原子普通出售和正式HTTP/UI；未開放任何公共新入口。

### A13.74 普通出售實際交易候選
- 原版 basic.cgi::item_do L2586–2608 及 L2610–2635：依現存行序選取一整列、原價f31×剩餘耐久、60秒等待、使用間隔、原上限，增加現金、移除整列。新內部交易服務以本人完整原序、明確身份、既有候選價格為基礎；不依客戶端金額或排序、不將回收貨架當普通出售。
- BEGIN IMMEDIATE 內先 active actor 每日舊稅基結算、重新選取、本人刪列及usage/order cascade、現金、refresh tax、owner request receipt 同步提交，拒絕／故障全回滾，重送原回執。啟動只建回執schema及保留歷史身份，不開放HTTP；本輪限已核普通購入完整集合、先前清掃/分類完成且正價，其他來源、零價、完整表單可達性、正式 actor/入浴/Origin/afterSave 等接線仍待核，不把限制稱原版永久規則。
- 新真百貨受控週一測試含跨帳、59秒拒絕、receipt故障、舊300萬稅基/納3萬/銀行975000、現金、刪列/歷史/身份及重開重送；待CI，不是獨立真人驗收。

### A13.75 原版明確零價出售
basic.cgi::item_do L2592–2607 無正價限制，既有原封Perl oracle包含f31=0；對既有已核購入來源、可合法選取、明確數字0的原欄允許零收入整列移除及回執，不把空白/未知來源當0。A13.74未合候選舊CHECK(amount>0)實際DB可在SAVEPOINT升級為>=0，保留所有舊回執id/內容及sqlite_sequence；既有正價交易不改。新增受控f31邊界（真購入後受控修改，非宣稱自然零價購入）、空白拒絕、舊回執升級與重開重送測試。其他來源及正式玩家入口未開放。

### A13.76 普通出售接入已核回收購入來源（候選）

- 實讀凍結 basic.cgi L2586–2608、recycle.cgi L148–163，承繼 A13.50.2 已核真回收買入 f31 及 A13.55 原版 append 順序契約。僅將 __web_recycle__ 加入完整普通交易集合，保留真本人原序、特殊商品拒絕、欄位檢查、前置寫回、銀行 hook、零價及回執；不改回收店30分鐘、20萬上限、貨架或原價。
- 新受控測試從既有持有列 fixture 走真回收出售、真回收買入，再走普通出售交易；原50萬→回收20萬→買入16萬（f31=32000）→普通出售16萬，59.999秒拒絕、60秒成功而原回收入口仍拒絕；核本人/他人、貨架/原收據不變、故障全回滾、重開雙回執重送及 FK。未取得新CI前不宣稱通過，非自然玩家驗收，仍未公開HTTP/UI。其他來源、全表單、角色刪除與清掃尚待。

- 角色生命週期補件：沿現有 deleteSoloCharacter 與 users ON DELETE CASCADE、物品 AUTOINCREMENT，不另造刪角權威或改安全確認。新增真單機建角／HTTP錯名及未確認拒絕／確認刪角／同名重建／process restart 整合測試，受控貨架及時鐘直接走真 purchase/sale service；驗普通出售與購入回執、行序及身份清除，舊 itemId 請求不能回放或作用於新列，相同 requestId 可用於新生命週期，後續新回執重播與FK。新CI未取得，非公開出售HTTP或真人驗收。
