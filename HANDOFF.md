目前階段：Step 3 → Step 4｜已完成真實 Gmail role="link" 副本切換鈕、收合收件者列展開與簽名檔 -- 分隔線修復並通過測試，進入唯讀審查
剛完成項目：修補 src/gmail-compose.js 支援 role="link" 副本切換鈕、.aoD.hl/收件者收合展開、簽名檔前緊鄰 -- 分隔線與隱藏輔助欄排除；補齊 tests/gmail.test.cjs 33 項全數通過
關鍵檔案與目標函式：src/gmail-compose.js（toggleSelector, hasCopyField, toField, bodyContent, compose）；tests/gmail.test.cjs
待辦事項／已知限制：待 Codex 全新唯讀 Session 審查最新提交並取得 LGTM 後執行全量回歸與重新打包 .zip
建議下一棒代理與分支名稱：Codex（唯讀審查，low.config.toml）｜分支：fix/gmail-compose-button-and-attachment-rename
