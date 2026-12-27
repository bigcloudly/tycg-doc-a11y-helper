目前階段：Step 3 → Step 4｜已補上資源反斜線直接拒絕與既有 ZIP 魔數/manifest 檢核並完成測試，進入最終唯讀複審
剛完成項目：scripts/pack_extension.py 拒絕資源路徑含反斜線並以 ZIP 魔數與 manifest.json 檢核覆寫保護；tests/pack_extension_test.py 擴充至 16 項測試（15 通過、1 Windows symlink 略過）
關鍵檔案與目標函式：scripts/pack_extension.py（_validate_resource, _is_existing_package_zip, _build_zip）；tests/pack_extension_test.py
待辦事項／已知限制：待 Codex 全新唯讀 Session 最終複審取得 LGTM 後進入 Step 7 全量回歸與實際產出 ZIP 驗證
建議下一棒代理與分支名稱：Codex（最終唯讀複審，low.config.toml）｜分支：feat/cws-package-script
