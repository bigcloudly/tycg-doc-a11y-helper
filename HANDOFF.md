目前階段：Step 3 → Step 4｜已完成中英混排 PDF 字型切換、基線容忍、未映射字碼跳過與圖表結尾詞修復，進入唯讀審查
剛完成項目：修補 src/attachment-title.js（TITLE_END 增示意圖等結尾、無 CMap 英文字型設為 null 不誤套 defaultMap、decodeGlyphs 不清空整段、Tm/Td 同列容忍 ±3pt）；tests/attachment-title-js.test.cjs + gmail.test.cjs 共 50 項全數通過
關鍵檔案與目標函式：src/attachment-title.js（TITLE_END, decodeGlyphs, decodePdfTextOperators, extractPdfTitle）；tests/attachment-title-js.test.cjs
待辦事項／已知限制：待 Codex 全新唯讀 Session 審查最新提交後執行全量回歸與重新打包 .zip 供實機驗收
建議下一棒代理與分支名稱：Codex（唯讀審查，low.config.toml）｜分支：fix/gmail-compose-button-and-attachment-rename
