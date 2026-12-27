目前階段：Step 3 → Step 4｜已收斂 composeButton() 文字備援比對至 Gmail 側欄導覽區並完成測試，進入最終唯讀複審
剛完成項目：修補 src/gmail-compose.js composeButton() 優先比對專屬選擇器並限縮文字備援於側欄導覽區；補齊 tests/gmail.test.cjs 防誤點測試（32 項全數通過）
關鍵檔案與目標函式：src/gmail-compose.js（composeButton）；tests/gmail.test.cjs
待辦事項／已知限制：待 Codex 全新唯讀 Session 複審最新 git diff main...HEAD（附完整 checkFilename 原碼）取得 LGTM 後進入全量回歸與驗收摘要
建議下一棒代理與分支名稱：Codex（最終唯讀複審，low.config.toml）｜分支：fix/gmail-compose-button-and-attachment-rename
