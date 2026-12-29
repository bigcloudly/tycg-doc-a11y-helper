目前階段：Step 3 → Step 4｜已完成 Buffer SHA-256 驗證、itemId/crxVersion 必填、main 歷史核對與安全還原保護並完成本機 Commit，進入最終唯讀複審
剛完成項目：強化 scripts/cws-publish.cjs（nlink>1 拒絕、Buffer SHA-256 驗證、itemId/crxVersion 必填）；release.yml（單一商店鎖、main 歷史驗證、送審前複驗標籤與資產雜湊）；release.py（確認後檔案內容比對與跨分支防誤還原）；同步 docs/release-setup.md 與 28+4 項單元測試
關鍵檔案與目標函式：scripts/cws-publish.cjs；.github/workflows/release.yml；scripts/release.py；docs/release-setup.md；tests/cws-publish.test.cjs；tests/release_script_test.py
待辦事項／已知限制：待 Codex 全新唯讀 Session 複審最新 HEAD 回覆 LGTM 後，執行合併前全量回歸、本機打包 v0.2.0.zip 與 Edge 冒煙測試
建議下一棒代理與分支名稱：Codex（唯讀複審，low.config.toml）｜分支：feat/release-automation-v0.2.0
