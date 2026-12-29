目前階段：Step 3 → Step 4｜已完成雙 Job 權限隔離、標籤與資產雜湊核對、完整 refspec 原子推送與單一 FD ZIP 驗證，157 項 Node 測試與 36 項 Python 測試通過，進入最終唯讀複審
剛完成項目：將 release.yml 拆為唯讀 build 與受保護 publish 雙 Job；release.py 補齊確認後重檢與完整 refspec 原子推送；cws-publish.cjs 改為單一 FD 防 TOCTOU 讀檔並僅認官方 lastAsyncUploadState 與版本/itemId 核對；補齊單元測試並完成本機 Commit
關鍵檔案與目標函式：.github/workflows/release.yml；scripts/release.py（prepare_release_files、main）；scripts/cws-publish.cjs（readValidatedZip、uploadPackage、waitForUploadReady）；tests/cws-publish.test.cjs；tests/release_script_test.py
待辦事項／已知限制：待 Codex 全新唯讀 Session 複審最新 HEAD 回覆 LGTM 後，執行合併前全量回歸、本機打包 v0.2.0.zip 與 Edge 冒煙測試
建議下一棒代理與分支名稱：Codex（唯讀複審，low.config.toml）｜分支：feat/release-automation-v0.2.0
