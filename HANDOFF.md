目前階段：Step 3 → Step 4｜已完成 Gmail 撰寫按鈕與附件內容標題重命名實作與全量測試，準備 Codex 唯讀審查
剛完成項目：修補 src/gmail-compose.js 與 src/gmail.js 多重撰寫按鈕選擇器與新分頁重試；整合 src/attachment-title.js 與 src/gmail-helper.js 實現公文與手選附件離線依內容改名、預覽顯示、非法字元消毒與重名去重；補齊 manifest.json 與 tests/gmail.test.cjs
關鍵檔案與目標函式：src/gmail-compose.js（compose）；src/gmail.js；src/gmail-helper.js；src/gmail.html；src/attachment-title.js；manifest.json；tests/gmail.test.cjs
待辦事項／已知限制：待 Codex 全新唯讀 Session 審查 git diff main...HEAD 並確認無安全或邊界風險
建議下一棒代理與分支名稱：Codex（唯讀審查，low.config.toml）｜分支：fix/gmail-compose-button-and-attachment-rename
