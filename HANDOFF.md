目前階段：Step 7｜已完成全部副本防呆修補、全量回歸測試與最新 .zip 打包，停等使用者實機驗證與合併確認
剛完成項目：修補 src/gmail-compose.js hasCopyField 與 hasResidue 兩項邊界防呆並補齊 tests/gmail.test.cjs（33 項全數通過）
關鍵檔案與目標函式：src/gmail-compose.js（hasCopyField, hasResidue, toField）；tests/gmail.test.cjs
待辦事項／已知限制：待使用者重新載入擴充功能實測 Gmail 帶入並確認後合併回 main
建議下一棒代理與分支名稱：Antigravity（待使用者實測與確認合併）｜分支：fix/gmail-compose-button-and-attachment-rename
