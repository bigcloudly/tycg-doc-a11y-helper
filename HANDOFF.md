目前階段：Step 3 → Step 4｜已完成 Gmail PeopleKit 草稿寫入與 PDF /ObjStm、跨片段標題及多附件備援修復，準備 Codex 唯讀審查
剛完成項目：修補 src/gmail-compose.js 縮小殘留與 chip 判定、原生 setter 觸發 PeopleKit 與失敗步驟回報；修補 src/attachment-title.js 支援 /ObjStm、1–4 byte 字碼與跨片段合併及常見操作說明/指南標題；修補 src/gmail-helper.js 多附件清單備援配對；補齊 tests/gmail.test.cjs 與 tests/attachment-title-js.test.cjs
關鍵檔案與目標函式：src/gmail-compose.js；src/attachment-title.js；src/gmail-helper.js；src/gmail.js；tests/gmail.test.cjs；tests/attachment-title-js.test.cjs
待辦事項／已知限制：待 Codex 全新唯讀 Session 審查最新變更並取得 LGTM 後重新打包 .zip 供實機驗收
建議下一棒代理與分支名稱：Codex（唯讀審查，low.config.toml）｜分支：fix/gmail-compose-button-and-attachment-rename
