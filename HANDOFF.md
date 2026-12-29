目前階段：Step 3 → Step 4｜已補齊 scripts/release.py 索引乾淨檢查、blob OID 逐檔還原與新提交父提交／內容驗證，5 項測試全數通過並完成本機 Commit，進入最終唯讀複審
剛完成項目：新增 git_blob_oid 並強化 prepare_release_files 與 main 的暫存／提交驗證與逐檔回復，補齊 test_release_sha 與暫存不乾淨測試
關鍵檔案與目標函式：scripts/release.py（git_blob_oid、prepare_release_files、main）；tests/release_script_test.py
待辦事項／已知限制：待 Codex 全新唯讀 Session 複審最新 HEAD 回覆 LGTM 後，執行合併前全量回歸、本機打包 v0.2.0.zip 與 Edge 冒煙測試
建議下一棒代理與分支名稱：Codex（唯讀複審，low.config.toml）｜分支：feat/release-automation-v0.2.0
