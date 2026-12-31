目前階段：Step 3 → Step 4｜已完成本機轉檔與 OCR 助手重打包腳本實作與單元測試，進入唯讀審查
剛完成項目：更新 .gitignore 忽略青溪版本機轉檔助手/；新增 scripts/pack_converter.py、scripts/pack-converter.cmd 與 tests/pack_converter_test.py（4 項測試通過、Python 3.12 AST 通過）；更新 .github/workflows/test.yml 與 README.md
關鍵檔案與目標函式：.gitignore；scripts/pack_converter.py（find_source_zip, build_converter_zip, main）；scripts/pack-converter.cmd；tests/pack_converter_test.py；.github/workflows/test.yml；README.md
待辦事項／已知限制：待 Codex 全新唯讀 Session 審查 git diff main...HEAD 並確認無安全或邊界風險，再實跑真實 2 GB 串流打包驗證
建議下一棒代理與分支名稱：Codex（唯讀審查，low.config.toml）｜分支：feat/converter-helper-packager
