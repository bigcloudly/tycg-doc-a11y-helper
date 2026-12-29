目前階段：Step 3 → Step 4｜已完成審查待修正清單修復並通過 132 項 Node 測試與 32 項 Python 測試，進入二次唯讀複審
剛完成項目：移除 manifest.json 多餘 api.github.com 權限；收緊 Release URL 精確正則與固定 tag 網址組裝；popup.js 區分可更新／已是最新／高於正式版／尚無正式版四種文案並補齊單元測試；已清除 BOM 並完成本機 Commit
關鍵檔案與目標函式：manifest.json；src/version-check.js（sanitizeReleaseUrl、readQingxiVersion）；src/content.js（CHECK_QINGXI_VERSION 回呼）；src/popup.js；tests/version-check.test.cjs
待辦事項／已知限制：待 Codex 全新唯讀 Session 複審最新 HEAD 後執行合併前回歸與瀏覽器冒煙測試
建議下一棒代理與分支名稱：Codex（唯讀複審，low.config.toml）｜分支：chore/update-fork-branding-and-release-check
