# A13.95 有效優惠券格位與原版零列寫回獨立分切

來源 #165 9e57f9508229acdb85a66064bac454d161799c51 的 A13.23/24/26；正式基線 968c8f6f3cf7f5c7616913e46f5ecfd1369e0bfe。凍結 master f74e077780ed96f9b271f66e5afe63037c7c7403。

- command.pl L2003–2021 / gifutoya.cgi L168–190：正耐久ギフト計一格；唯一 character_coupons 正額等同一有效券列。本人背包、百貨/自販、住宅店、禮品轉換共用計數；無舊券表的隔離 fixture 不造表。
- basic.cgi L2214–2222、2364–2373、2606–2625；dat_dir/prezento.cgi L2 回制、間隔0及空白最後使用；coupon.cgi::coupon_do 扣至0保留行。僅明確開啟本人持有物或成功 useLegacyItem 的交易寫回清理零券帳；GET state、重啟、拒絕、重送不清掃。不擴其他物品清掃或出售。
- POST inventory/open 僅空 body、原 session/Origin/浴池 guard，無客端本人/時間；UI 點擊/鍵盤/設施捷徑明確開啟，非 render hook；不應用過期 snapshot。三個既有候選測試整段承繼、新轉換及真 HTTP 受控零券帳測試。非真人或自然取得，待 Actions。
- 普通寄券、實體券轉換/出售、家庭/企業/闇市仍保留 #165，未混入本分切，需後繼獨立交付。
