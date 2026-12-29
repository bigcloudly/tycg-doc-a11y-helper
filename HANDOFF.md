目前階段：Step 3 → Step 4｜已完成 Gmail 圖片附件離線 OCR 與公文內文備援命名實作及測試，進入唯讀審查
剛完成項目：更新 src/gmail.html 載入離線 Tesseract.js；擴充 src/gmail-helper.js 支援圖片格式辨識與公文內文多格式配對；更新 src/gmail.js 支援本機 /ocr-file 優先、離線 Tesseract.js 備援與草稿切換隔離；補齊 tests/gmail.test.cjs（35 項全數通過）
關鍵檔案與目標函式：src/gmail.html；src/gmail-helper.js（isImageAttachment, canIdentifyTitle, attachmentTitle, documentAttachmentTitle）；src/gmail.js（refreshAttachmentNames, OCR 輔助）；tests/gmail.test.cjs
待辦事項／已知限制：待 Codex 全新唯讀 Session 審查 git diff main...HEAD 並確認無安全或邊界風險
建議下一棒代理與分支名稱：Codex（唯讀審查，low.config.toml）｜分支：feat/gmail-image-attachment-title
