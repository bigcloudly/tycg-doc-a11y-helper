目前階段：Step 3 → Step 4｜已為 scripts/release.py run_cmd 補齊 PYTHONUTF8=1 與 PYTHONIOENCODING=utf-8 並通過 8 項測試與本機 Commit，進入最終唯讀複審
剛完成項目：於 run_cmd 明確設定子程序 UTF-8 環境變數並實測中文解碼通過（test_run_cmd_utf8_env），維持 UTF-8 無 BOM
關鍵檔案與目標函式：scripts/release.py（run_cmd）；tests/release_script_test.py
待辦事項／已知限制：待 Codex 全新唯讀 Session 複審最新 HEAD 回覆 LGTM 後，執行合併前全量回歸、本機打包 v0.2.0.zip 與 Edge 冒煙測試
建議下一棒代理與分支名稱：Codex（唯讀複審，low.config.toml）｜分支：feat/release-automation-v0.2.0
