目前階段：Step 3 → Step 4｜已完成 v0.2.0 升版、CWS API v2 送審腳本、GitHub Actions 與本機發佈腳本實作，139 項 Node 測試與 35 項 Python 測試通過，進入唯讀審查
剛完成項目：新增 scripts/cws-publish.cjs、scripts/release.py、scripts/release.cmd、.github/workflows/release.yml、.env.example、docs/release-setup.md 與對應單元測試，更新 manifest.json、README.md 與 .github/workflows/test.yml 並完成本機 Commit
關鍵檔案與目標函式：scripts/cws-publish.cjs（validateConfig、validateZipPath、exchangeAccessToken、uploadPackage、waitForUploadReady、publishItem）；scripts/release.py（parse_version、update_manifest_version、update_readme_version、main）；.github/workflows/release.yml；.github/workflows/test.yml；manifest.json
待辦事項／已知限制：待 Codex 全新唯讀 Session 審查 git diff main...HEAD 的安全性（密鑰隔離、命令注入、GitHub Actions 表達式注入）、CI 相容性（Node 22 / Python 3.12）與邊界條件
建議下一棒代理與分支名稱：Codex（唯讀審查，low.config.toml）｜分支：feat/release-automation-v0.2.0
