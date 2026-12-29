目前階段：Step 3 → Step 4｜已補齊配發數量／表格上方標題與課程表等兩行標題合併規則並通過測試，進入唯讀審查
剛完成項目：修補 src/attachment-title.js 支援配發/核定數量與表格上方標題、補充課程表/時程表/日程表/流程表/議程表/報名表結尾詞並完整合併兩行標題；tests/attachment-title-js.test.cjs 與 gmail.test.cjs 共 47 項全數通過
關鍵檔案與目標函式：src/attachment-title.js（TITLE_END, TABLE_FIELD, extractTitleFromLines, extractContentHeading）；tests/attachment-title-js.test.cjs
待辦事項／已知限制：待 Codex 全新唯讀 Session 審查最新提交後執行全量回歸與重新打包 .zip 供實機驗收
建議下一棒代理與分支名稱：Codex（唯讀審查，low.config.toml）｜分支：fix/gmail-compose-button-and-attachment-rename
