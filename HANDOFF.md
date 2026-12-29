目前階段：Step 3 → Step 4｜已完成 404 公開倉庫二次驗證修復、全量單元測試與瀏覽器實機 CORS 冒煙驗證，進入最終唯讀複審
剛完成項目：修補 src/version-check.js 於 404 時二次查驗 REPO_API（僅確認公開倉庫才回傳 noRelease，否則走 unavailable 60 秒退避），補齊雙 404 單元測試並完成本機 Commit
關鍵檔案與目標函式：src/version-check.js（releaseFetchOptions、readQingxiVersion）；tests/version-check.test.cjs
待辦事項／已知限制：待 Codex 全新唯讀 Session 複審最新 HEAD 通過 LGTM 後進入收尾回報
建議下一棒代理與分支名稱：Codex（唯讀複審，low.config.toml）｜分支：chore/update-fork-branding-and-release-check
