目前階段：Step 3 → Step 4｜已完成固定 OID 原子推送、originals 寫入前比對與 build 階段前置 main 檢查並通過全部測試與本機 Commit，進入最終唯讀複審
剛完成項目：更新 scripts/release.py（expected_bytes 寫入前核對、固定 release_sha 與 tag_oid 原子推送）、.github/workflows/release.yml（build 階段前置 main compare 檢查）與 tests/release_script_test.py（7 項全過）
關鍵檔案與目標函式：scripts/release.py（update_manifest_version、update_readme_version、prepare_release_files、main）；.github/workflows/release.yml（build job）；tests/release_script_test.py
待辦事項／已知限制：待 Codex 全新唯讀 Session 複審最新 HEAD 回覆 LGTM 後，執行合併前全量回歸、本機打包 v0.2.0.zip 與 Edge 冒煙測試
建議下一棒代理與分支名稱：Codex（唯讀複審，low.config.toml）｜分支：feat/release-automation-v0.2.0
