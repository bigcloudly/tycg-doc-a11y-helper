目前階段：Step 3 → Step 4｜已修復 Word PDF 跨 BT...ET 相同 y 座標視覺行合併並通過 52 項測試，進入唯讀審查
剛完成項目：修補 src/attachment-title.js decodePdfTextOperators() 跨 BT...ET 保留相同 y 座標視覺行（僅在 >3pt 位移或明確換行時切行）；補齊 tests/attachment-title-js.test.cjs 兩項 Word PDF 回歸測試（52 項全數通過）
關鍵檔案與目標函式：src/attachment-title.js（decodePdfTextOperators）；tests/attachment-title-js.test.cjs
待辦事項／已知限制：待 Codex 全新唯讀 Session 審查最新提交後執行全量回歸與重新打包 .zip 供實機驗收
建議下一棒代理與分支名稱：Codex（唯讀審查，low.config.toml）｜分支：fix/gmail-compose-button-and-attachment-rename
