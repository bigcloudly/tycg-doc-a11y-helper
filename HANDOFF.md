目前階段：Step 3 → Step 4｜已完成 scripts/release.py 改用 written 作為唯一比對基準與單元測試並完成本機 Commit，進入最終唯讀複審
剛完成項目：移除 check_release 後重讀 expected，改於 check_release 後與確認後皆比對 written 並補齊 check_edit 測試（4 項全過、UTF-8 無 BOM）
關鍵檔案與目標函式：scripts/release.py（prepare_release_files）；tests/release_script_test.py
待辦事項／已知限制：待 Codex 全新唯讀 Session 複審最新 HEAD 回覆 LGTM 後，執行合併前全量回歸、本機打包 v0.2.0.zip 與 Edge 冒煙測試
建議下一棒代理與分支名稱：Codex（唯讀複審，low.config.toml）｜分支：feat/release-automation-v0.2.0
