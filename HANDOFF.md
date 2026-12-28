目前階段：Step 3 → Step 4｜已修復 recipientChips 逗號正則、data-name 備援與測試編碼並通過 33 項 Gmail 測試，進入最終唯讀複審
剛完成項目：還原 src/gmail-compose.js 中英文逗號正則 [^\s<>()，,:;"] 與 data-name 備援；還原 tests/gmail.test.cjs 繁中測試並補測逗號與 ? 合法地址
關鍵檔案與目標函式：src/gmail-compose.js（recipientChips）；tests/gmail.test.cjs
待辦事項／已知限制：待 Codex 全新唯讀 Session 複審取得 LGTM 後執行全量回歸與重新打包 .zip
建議下一棒代理與分支名稱：Codex（最終唯讀複審，low.config.toml）｜分支：fix/gmail-compose-button-and-attachment-rename
