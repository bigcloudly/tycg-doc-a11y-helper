目前階段：Step 3 → Step 4｜已完成 Codex 審查 4 項安全與併發修補及 37 項 Gmail 測試，進入最終唯讀複審
剛完成項目：修補 src/gmail.js（/ocr-file 契約驗證、Tesseract worker 序列化、暫時失敗不鎖死快取與寄送前不一致清快取）、修正 src/gmail-helper.js 註解亂碼、補齊 tests/gmail.test.cjs（37 項全數通過）
關鍵檔案與目標函式：src/gmail.js（recognizeImage, refreshAttachmentNames）；src/gmail-helper.js；tests/gmail.test.cjs
待辦事項／已知限制：待 Codex 全新唯讀 Session 複審最新提交取得 LGTM 後執行全量回歸與重新打包 .zip
建議下一棒代理與分支名稱：Codex（最終唯讀複審，low.config.toml）｜分支：feat/gmail-image-attachment-title
