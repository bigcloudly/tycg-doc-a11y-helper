目前階段：Step 3 → Step 4｜已補齊 scripts/release.py 全部還原路徑之分支／HEAD／逐檔內容與暫存區核對並完成本機 Commit，進入最終唯讀複審
剛完成項目：修補 prepare_release_files 的 finally 還原邏輯並補齊外部修改與跨分支取消發佈測試，4 項測試全數通過且 UTF-8 無 BOM
關鍵檔案與目標函式：scripts/release.py（prepare_release_files）；tests/release_script_test.py
待辦事項／已知限制：待 Codex 全新唯讀 Session 複審最新 HEAD 回覆 LGTM 後，執行合併前全量回歸、本機打包 v0.2.0.zip 與 Edge 冒煙測試
建議下一棒代理與分支名稱：Codex（唯讀複審，low.config.toml）｜分支：feat/release-automation-v0.2.0
