目前階段：Step 3 → Step 4｜已完成實作與本機全量測試，準備進入 Codex 唯讀審查
剛完成項目：修正 manifest.json 的 manifest_version 為 3；新增 scripts/pack_extension.py、scripts/pack-extension.cmd 與 tests/pack_extension_test.py；更新 README.md 與 .github/workflows/test.yml
關鍵檔案與目標函式：manifest.json；scripts/pack_extension.py（validate_manifest, collect_package_files, build_zip, main）；scripts/pack-extension.cmd；tests/pack_extension_test.py；README.md；.github/workflows/test.yml
待辦事項／已知限制：待 Codex 全新唯讀 Session 審查 git diff main...HEAD 並確認無安全或邊界風險
建議下一棒代理與分支名稱：Codex（唯讀審查，low.config.toml）｜分支：feat/cws-package-script
