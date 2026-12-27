目前階段：Step 3 → Step 4｜已完成 Codex 審查待修正清單修復與測試，準備重新唯讀複審
剛完成項目：修補 scripts/pack_extension.py（symlink/junction 防護、暫存檔 os.replace 原子取代、版本全零與前導零檢核、資源對齊最終 ZIP 清單）、簡化 scripts/pack-extension.cmd 移除參數與 CMDCMDLINE 解析、擴充 tests/pack_extension_test.py
關鍵檔案與目標函式：scripts/pack_extension.py（validate_manifest, collect_package_files, build_zip）；scripts/pack-extension.cmd；tests/pack_extension_test.py
待辦事項／已知限制：待 Codex 全新唯讀 Session 複審最新 git diff main...HEAD 取得 LGTM
建議下一棒代理與分支名稱：Codex（唯讀複審，low.config.toml）｜分支：feat/cws-package-script
