目前階段：Step 3 → Step 4｜已補齊 Windows 保留名稱（含句點前空白與上標數字）檢查與測試，進入最終唯讀複審
剛完成項目：修補 src/gmail-helper.js attachmentNames() 保留名稱比對邏輯並補測 CON .資料 與 COM¹；tests/gmail.test.cjs 32 項全數通過
關鍵檔案與目標函式：src/gmail-helper.js（attachmentNames）；tests/gmail.test.cjs
待辦事項／已知限制：待 Codex 全新唯讀 Session 複審最新 git diff main...HEAD（附 compose 空白草稿驗證與 checkFilename 原碼）取得 LGTM
建議下一棒代理與分支名稱：Codex（最終唯讀複審，low.config.toml）｜分支：fix/gmail-compose-button-and-attachment-rename
