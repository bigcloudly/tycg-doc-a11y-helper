目前階段：Step 7｜已完成 ATTACH1 配發數量／表格標題與 ATTACH2 課程表兩行合併修復、安全審查修補、全量回歸與最新 .zip 打包
剛完成項目：修補 src/attachment-title.js 年份前綴豁免、拆行表頭排除與培訓課程線性判定，補齊 tests/attachment-title-js.test.cjs（14 項全數通過）
關鍵檔案與目標函式：src/attachment-title.js（TITLE_END, TABLE_FIELD, titleEnd, extractTitleFromLines, extractContentHeading）；tests/attachment-title-js.test.cjs
待辦事項／已知限制：待使用者重新載入擴充功能實測兩份附件完整改名並確認後合併回 main
建議下一棒代理與分支名稱：Antigravity（待使用者實測與確認合併）｜分支：fix/gmail-compose-button-and-attachment-rename
