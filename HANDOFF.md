目前階段：Step 7｜已完成舊快照釋放修正、全量回歸測試與 Edge 冒煙測試
剛完成項目：草稿切換時立即釋放過期瀏覽器分段快照並補齊測試；20 支 JS 語法、110 項 Node 測試、16 項 Python 測試與 Edge 冒煙全數通過
關鍵檔案：src/content.js, tests/gmail.test.cjs, HANDOFF.md
待辦事項／已知限制：helper/start-helper.ps1 保留 PowerShell 5.1 所需 UTF-8 BOM；9 支 Playwright 測試因未安裝 playwright 未執行，尚未於真實線上 Gmail/EDMS 網站實測
建議下一棒代理與分支名稱：Codex（最終唯讀審查）｜分支：feat/gmail-send-phase2
