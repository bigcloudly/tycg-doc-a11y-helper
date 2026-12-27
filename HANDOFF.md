目前階段：Step 3 → Step 4｜已完成 Gmail 收件人欄位、簽名檔與繁中 PDF ToUnicode/公文備援標題修復與測試，準備 Codex 唯讀審查
剛完成項目：修補 src/gmail-compose.js 排除同列副本切換按鈕並支援 peoplekit-id 與新版簽名檔；修補 src/attachment-title.js 支援 ToUnicode CMap/UTF-16BE/TJ/FlateDecode；修補 src/gmail-helper.js 與 src/gmail.js 支援公文內文備援命名；補齊 tests/attachment-title-js.test.cjs 與 tests/gmail.test.cjs
關鍵檔案與目標函式：src/gmail-compose.js（toField, hasCopyField, rejectCopyChip, bodyContent）；src/attachment-title.js；src/gmail-helper.js；src/gmail.js；tests/attachment-title-js.test.cjs；tests/gmail.test.cjs
待辦事項／已知限制：待 Codex 全新唯讀 Session 審查最新提交並取得 LGTM 後重新打包 .zip 供實機驗收
建議下一棒代理與分支名稱：Codex（唯讀審查，low.config.toml）｜分支：fix/gmail-compose-button-and-attachment-rename
