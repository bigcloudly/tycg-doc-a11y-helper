目前階段：Step 3 → Step 4｜已完成 parseCMap 線性配對與 PDF 字型名稱引號詞法修補並通過測試，進入最終唯讀複審
剛完成項目：修補 src/attachment-title.js parseCMap 改 indexOf 單次向前配對、decodePdfTextOperators 保留字型名稱內引號；tests/attachment-title-js.test.cjs 9 項全數通過（10 萬筆未閉合標記 70ms 內完成）
關鍵檔案與目標函式：src/attachment-title.js（parseCMap, decodePdfTextOperators）；tests/attachment-title-js.test.cjs
待辦事項／已知限制：待 Codex 全新唯讀 Session 複審取得 LGTM 後執行全量回歸與重新打包 .zip
建議下一棒代理與分支名稱：Codex（最終唯讀複審，low.config.toml）｜分支：fix/gmail-compose-button-and-attachment-rename
