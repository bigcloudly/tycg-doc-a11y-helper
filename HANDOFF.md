目前階段：Step 3 → Step 4｜已完成共用 tr、name="to" 容器、隱藏 Cc/Bcc 與收合列內隱藏 input 修復並通過 33 項 Gmail 測試，進入唯讀審查
剛完成項目：修補 src/gmail-compose.js 優先使用 [name="to"]/[data-recipient-type="to"] 容器、不因共用 tr 內隱藏空白 Cc/Bcc 或收合列隱藏 input 阻擋展開與填入、放寬 copyToggle 快捷鍵提示；補齊 tests/gmail.test.cjs 33 項全數通過
關鍵檔案與目標函式：src/gmail-compose.js（recipientSelector, copyToggle, hasCopyField, toField, rejectCopyChip, compose）；tests/gmail.test.cjs
待辦事項／已知限制：待 Codex 全新唯讀 Session 審查最新提交並取得 LGTM 後執行全量回歸與重新打包 .zip
建議下一棒代理與分支名稱：Codex（唯讀審查，low.config.toml）｜分支：fix/gmail-compose-button-and-attachment-rename
