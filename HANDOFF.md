目前階段：Step 3 → Step 4｜已完成 PDF 解析 DoS 防護強化與回歸測試，進入最終唯讀複審
剛完成項目：修補 src/attachment-title.js（CMap 100,000 次整檔預算、16 KiB 分塊解壓與 2 MiB/8 MiB 上限、O(n) 線性文字運算子掃描器）；tests/attachment-title-js.test.cjs 擴充至 9 項全數通過
關鍵檔案與目標函式：src/attachment-title.js（parseCMap, inflateBytes, decodePdfTextOperators, extractPdfTitle）；tests/attachment-title-js.test.cjs
待辦事項／已知限制：待 Codex 全新唯讀 Session 複審取得 LGTM 後執行全量回歸與重新打包 .zip
建議下一棒代理與分支名稱：Codex（最終唯讀複審，low.config.toml）｜分支：fix/gmail-compose-button-and-attachment-rename
