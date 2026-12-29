目前階段：Step 3 → Step 4｜已完成客製化署名、版本統一為 0.1.0 與 GitHub Releases 版本檢查實作，131 項 Node 測試與 32 項 Python 測試全數通過，進入唯讀審查
剛完成項目：更新 manifest.json、src/content.js、src/version-check.js、src/popup.html、src/popup.js、README.md，並新增 tests/version-check.test.cjs；通過 JS 語法、JSON、UTF-8 無 BOM 與全量單元測試
關鍵檔案與目標函式：manifest.json；src/content.js（EXTENSION_VERSION、init footer 與更新連結驗證）；src/version-check.js（parseReleaseTag、sanitizeReleaseUrl、readQingxiVersion、checkQingxiVersion）；src/popup.html；src/popup.js；README.md；tests/version-check.test.cjs
待辦事項／已知限制：待 Codex 全新唯讀 Session 審查 git diff main...HEAD 後，執行合併前回歸與瀏覽器冒煙測試
建議下一棒代理與分支名稱：Codex（唯讀審查，low.config.toml）｜分支：chore/update-fork-branding-and-release-check
