# 雙代理協作與開發規範（AGENTS.md）

本文件規範本專案（桃園公文小助手客製化版）於雙代理協作模式下之開發流程、技術棧限制、版本控制紀律、安全性紅線與測試驗收門檻。

---

## 1. 專案技術棧與常用指令

- **專案性質**：對外公開部署之 Chrome / Edge Extension（Manifest V3），主體為純原生 JavaScript（`src/`，免打包、直接以未封裝方式載入），搭配選配本機工具（`helper/` Python 3 與 Windows PowerShell）。
- **CI 相容性紅線**：
  - 本機開發環境為 Node v26 / Python 3.15，但 GitHub Actions CI 環境為 **Node 22 / Python 3.12**。
  - **嚴禁**使用 Node 22 / Python 3.12 以上專屬語法或 API，確保與 CI 執行環境完全相容。
- **Windows 環境提示**：若於 PowerShell 遇到指令碼執行原則封鎖（`.ps1` 無法執行），請改用 `.cmd` 後綴（如 `codex.cmd`、`npm.cmd`）或透過 `cmd /c` 執行。
- **常用檢查與測試指令**：
  - **JS 語法檢查**：
    ```powershell
    node --check src/announcement.js
    node --check src/attachment-title.js
    node --check src/content.js
    ```
  - **Node 單元測試**：
    ```powershell
    node --test tests/attachment-title-js.test.cjs tests/announcement-background.test.cjs tests/archive.test.cjs tests/attachments.test.cjs tests/monica.test.cjs
    ```
  - **Python 單元測試（使用專案 `.venv`）**：
    ```powershell
    .venv\Scripts\python.exe -m unittest tests/attachment_title_test.py tests/merge_pdfs_test.py -v
    ```

---

## 2. 雙代理協作分工與交接機制

### 7 步驟交替接力流程
1. **開工（Antigravity）**：需求對齊、從 `main` 開立新功能分支、更新 `HANDOFF.md` 規格。
2. **主要開發（Codex）**：讀取 `HANDOFF.md` 實作功能並完成本機 Commit。
3. **測試（Antigravity）**：執行 JS / Python 測試與語法檢查，回寫結果至 `HANDOFF.md`。
4. **把關（Codex，須開全新 Session 且唯讀不改碼）**：針對 `git diff main...HEAD` 與測試報告審查安全性與邊界條件，僅輸出問題清單。
5. **檢視結果（Antigravity）**：彙整測試與審查結果，於 `HANDOFF.md` 列出明確「待修正清單」。
6. **修正（Codex）**：嚴格依待修正清單修復並完成本機 Commit。
7. **收尾（Antigravity）**：執行回歸測試與瀏覽器冒煙測試，產出驗收摘要後停下，待使用者確認後方可合併回 `main`。

### 功能開發互動節奏（Antigravity 專屬規範）
1. **需求對齊階段（問答制、一次一題）**：
   - 收到新功能構想時**禁止直接寫碼**。
   - 透過互動問答釐清模糊點與邊界條件，**每次回覆只問一個具體問題**。
   - 全部確認後，整理「需求與實作範圍摘要」並停下來，等待使用者明確說出「**開始**」。
2. **自主執行階段（收到「開始」後一路完成）**：
   - 收到「**開始**」後，連續推進完整開發歷程（切分支、實作、測試、修錯、本機自動 Commit 與更新 `HANDOFF.md`）。
   - 過程中**禁止逐階段停下詢問是否繼續**，僅在遇阻斷性錯誤、外部權限需求或須變更原需求時才暫停回報。
3. **合併前最終確認（`main` 分支門檻）**：
   - 開發、審查與驗收測試完成後，於功能分支產出驗收摘要並主動停下。
   - 合併至 `main`（及執行 `git push`）前，**必須經過使用者明確確認**。

### 跨代理交接機制（`HANDOFF.md`）
- 每次換手前，必須更新根目錄 `HANDOFF.md`，以 **3 到 5 行**簡潔記錄：
  1. 目前階段
  2. 剛完成項目
  3. 關鍵檔案
  4. 待辦事項／已知限制
  5. 建議下一棒代理與分支名稱

---

## 3. 版本控制與自動 Commit 紀律

- **分支保護**：嚴禁在 `main` 分支直接修改任何檔案；所有變更一律從最新 `main` 開立 `feat/`、`fix/`、`chore/` 分支進行。
- **Commit 格式**：一律採用「英文前綴 + 繁體中文說明」，例如：
  - `feat: 新增公文附件自動命名規則`
  - `fix: 修正跨頁批次歸檔進度條顯示異常`
  - `chore: 更新雙代理協作規範`
- **自動本機 Commit 授權與煞車**：
  - 僅在以下條件同時成立時，始可執行本機自動 Commit：
    1. 目前位於功能分支（非 `main`）。
    2. 對應的語法檢查與相關測試皆已通過。
    3. 明確列出檔案路徑執行 `git add <file1> <file2>`（**嚴禁使用 `git add .` 或 `git add -A`**）。
  - 未經使用者明確核准，**嚴禁執行 `git push` 或合併回 `main`**。

---

## 4. 安全性與公開部署紅線

- **機密隔離**：本專案為對外公開程式碼，敏感設定或憑證一律透過 `.env`（不追蹤）與 `.env.example`（僅含鍵名與範例）管理；嚴禁將 API 金鑰、帳號密碼、內部個人資料或單位機敏資訊寫入程式碼或提交入庫。
- **輸入與路徑消毒**：所有來自 DOM、訊息傳遞（`chrome.runtime`）、使用者設定及本機端點的外部輸入與檔案路徑，皆必須進行格式驗證與路徑消毒（防範路徑穿越與 XSS）。
- **外部工具呼叫**：`helper/` 內呼叫 LibreOffice、PowerShell 等外部程式時，一律使用參數陣列（例如 Python `subprocess.run([...], shell=False)`），**嚴禁字串拼接 Shell 指令**。
- **合併前審查**：合併回 `main` 前，必須由 Codex（全新 Session 唯讀模式）針對 `git diff main...HEAD` 執行安全性與邊界條件審查（可排除大型第三方/自動產生檔）。

---

## 5. 分級測試與驗收門檻

- **日常開發（Commit 前門檻）**：
  - 每次本機 Commit 前，必須執行受影響模組對應的 JS 語法檢查（`node --check`）或 Node / Python 單元測試並全數通過。
- **合併進 `main` 前（發布前門檻）**：
  - 執行完整 JS 語法檢查與 Node / Python 單元測試。
  - 完成 Codex 唯讀 Code Review 並修復待修正清單。
  - 由 Antigravity 完成瀏覽器實際載入與冒煙測試，並於使用者確認後始得合併。

---

## 6. 環境潔癖與最小改動

- **Python 隔離環境**：專案所需之 Python 相依套件（如 `pypdf`）一律安裝於專案根目錄隔離環境 `.venv/`，嚴禁安裝至系統全域 Python 環境。
- **最小改動原則**：專注於當前任務需求，不擅自重構與任務無關的既有程式碼或格式。
- **檔案潔癖**：所有新增或修改檔案一律使用 **UTF-8（無 BOM）** 編碼；嚴禁將大型暫存檔、測試輸出目錄（`test-output/`）、轉檔輸出或二進位執行檔提交入庫（僅允許極小型的必要測試樣本）。
