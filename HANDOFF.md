目前階段：Step 3 → Step 4｜已完成全部 6 項審查建議修復並通過所有語法、編碼與單元測試，進入最終唯讀複審
剛完成項目：收緊 CWS API v2 上傳／送審狀態白名單；release.yml 加上 concurrency 與 workflow_dispatch 遠端標籤 commit 核對；release.py 補上 origin/main 同步檢查、交易式還原保護與 --atomic 推送；release.cmd 改為純互動模式；兩份 workflow 加上 || exit 1 並完成本機 Commit
關鍵檔案與目標函式：scripts/cws-publish.cjs；.github/workflows/release.yml；.github/workflows/test.yml；scripts/release.py（prepare_release_files、main）；scripts/release.cmd；docs/release-setup.md；tests/cws-publish.test.cjs；tests/release_script_test.py
待辦事項／已知限制：待 Codex 全新唯讀 Session 複審最新 HEAD 回覆 LGTM 後，執行合併前全量回歸、本機打包 v0.2.0.zip 與 Edge 冒煙測試
建議下一棒代理與分支名稱：Codex（唯讀複審，low.config.toml）｜分支：feat/release-automation-v0.2.0
