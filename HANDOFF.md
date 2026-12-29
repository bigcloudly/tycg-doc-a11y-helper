目前階段：Step 3 → Step 4｜已改用 git hash-object 正規化 blob OID 與 runner.temp 獨立下載目錄並通過全部測試與本機 Commit，進入最終唯讀複審
剛完成項目：scripts/release.py 改用 git hash-object --path=<name> --stdin 相容 Windows core.autocrlf；release.yml 改下載至 runner.temp/release-pkg 並傳入 CWS_RELEASE_DIR；cws-publish.cjs 與兩組測試（28+5 項）全數通過
關鍵檔案與目標函式：scripts/release.py（run_cmd、git_blob_oid、prepare_release_files）；scripts/cws-publish.cjs（publishZipToChromeWebStore）；.github/workflows/release.yml；tests/release_script_test.py；tests/cws-publish.test.cjs
待辦事項／已知限制：待 Codex 全新唯讀 Session 複審最新 HEAD 回覆 LGTM 後，執行合併前全量回歸、本機打包 v0.2.0.zip 與 Edge 冒煙測試
建議下一棒代理與分支名稱：Codex（唯讀複審，low.config.toml）｜分支：feat/release-automation-v0.2.0
