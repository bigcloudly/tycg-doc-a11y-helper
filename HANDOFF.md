目前階段：Step 3 → Step 4｜已依實機 Gmail DOM JSON 修復 PeopleKit role="listbox" 容器辨識、收合展開與 chip 核對並通過測試，進入唯讀審查
剛完成項目：修補 src/gmail-compose.js 區分含 input[peoplekit-id] 之 PeopleKit 收件 listbox 與自動完成下拉選單，不因祖先「搜尋欄位」誤殺收件者 input，補齊中英文實機 DOM 測試（33 項全數通過）
關鍵檔案與目標函式：src/gmail-compose.js（isAuxiliary, toField, recipientChips, hasResidue, hasCopyField, compose）；tests/gmail.test.cjs
待辦事項／已知限制：待 Codex 全新唯讀 Session 審查最新提交並執行全量回歸與重新打包 .zip 供實機驗收
建議下一棒代理與分支名稱：Codex（唯讀審查，low.config.toml）｜分支：fix/gmail-compose-button-and-attachment-rename
