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
1. **開工（Antigravity）**：需求對齊、從 `main` 開立新功能分支、前期搜尋與整理最小上下文，並於 `HANDOFF.md` 明列目標檔案、函式與驗收條件。
2. **主要開發（Codex）**：依指定檔案路徑、函式與驗收條件進行局部實作或重構（不掃描全專案、不改無關檔案）。
3. **測試與本機 Commit（Antigravity）**：更新 `HANDOFF.md` 並精準 `git add` 後，依第 5 節對應變更類型執行該次暫存內容之檢查（JS／Python 測試與語法檢查、資源／設定檢查，以及 `HANDOFF.md` 交接格式、UTF-8 無 BOM 與 `git diff --cached --check`）；全數通過才完成本機 Commit，失敗則僅將關鍵錯誤堆疊與行號摘要回寫交給 Codex 修復。修復後須回到第 3 步重測。
4. **把關（Codex，須開全新獨立 Session 且唯讀不改碼）**：僅讀取 Antigravity 傳入之精簡 `git diff main...HEAD`（排除鎖定檔與大型第三方／建置產物）與測試通過摘要進行輕量審查；僅輸出潛在 Bug、風險點與具體修正建議（無問題僅回覆 `LGTM`）。收到 `LGTM` 時跳過第 5～6 步，直接進入第 7 步。
5. **檢視結果（Antigravity）**：彙整審查發現，於 `HANDOFF.md` 列出明確「待修正清單」。
6. **修正（Codex）**：嚴格依待修正清單局部修復，不重寫整檔。修正完成後須回到第 3 步重測並完成 Commit，再進入第 4 步重新複審。
7. **收尾（Antigravity）**：依第 5 節對應變更類型執行合併前回歸測試與瀏覽器冒煙測試（純文件／設定檔變更免跑瀏覽器冒煙）；若此時尚有新增或修改變更，須回到第 3 步完成檢查與本機 Commit，並由第 4 步複審最新 `HEAD`。確認無未提交變更後產出驗收摘要停下，待使用者確認後方可合併回 `main` 並結束該任務工作階段。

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
- 需要寫碼交接時（第 1、3、5 步），必須更新根目錄 `HANDOFF.md`，以 **3 到 5 行**簡潔記錄（第 4 步唯讀審查與第 7 步驗收停等期間免寫 `HANDOFF.md`，審查結果由 Codex 直接回傳 Antigravity）：
  1. 目前階段
  2. 剛完成項目
  3. 關鍵檔案與目標函式
  4. 待辦事項／已知限制（精簡摘要，不貼冗長 Log）
  5. 建議下一棒代理與分支名稱

### Codex 主力開發與 Code Review 省額度規範
- **設定檔盤點依據（位於 `~/.codex/`，本專案僅按檔名指定呼叫，嚴禁修改 `.toml` 原檔）**：
  - 預設 `config.toml`：`model = "gpt-6.2-sol"`、`model_reasoning_effort = "medium"`
  - `low.config.toml`：`model_reasoning_effort = "low"`（繼承預設模型）
  - `balanced.config.toml`：`model_reasoning_effort = "medium"`（繼承預設模型）
  - `deep.config.toml`：`model_reasoning_effort = "high"`（繼承預設模型）
- **核心協作與省額度守則**：
  1. **明確分工**：程式實作、重構與 Code Review 皆由 Codex 執行；Antigravity 專職負責前期檔案搜尋、上下文整理、執行測試／檢查、錯誤 Log 摘要、產出 `git diff` 與 Git 操作。
  2. **精準派工（最小上下文）**：Antigravity 呼叫 Codex 寫程式前，必須先列出「目標檔案路徑」、「需新增／修改的函式」與「驗收條件」，不得要求 Codex 自行掃描整個專案。
  3. **局部修改原則**：Codex 僅針對指定區塊或函式進行新增／修改，不得擅自重構無關檔案，亦避免不必要的整檔重寫。
  4. **錯誤回報瘦身**：測試或語法檢查失敗時，Antigravity 僅將關鍵錯誤堆疊與相關行號摘要交給 Codex 修復，不傳遞完整冗長的終端機 Log。
  5. **輕量 Code Review（獨立執行）**：測試通過後，Antigravity 必須開立新的單次 Codex 呼叫進行 Code Review，僅傳入精簡後的 `git diff`（排除鎖定檔與編譯／第三方產物）與測試通過摘要，不得沿用開發階段的對話歷史。Codex 僅輸出潛在 Bug、風險點與具體修正建議（無問題則回覆 `LGTM`），不輸出冗長總結或重寫完整程式碼；若安全或邊界判斷取決於未出現在 diff 中的呼叫端或驗證函式，須具體指出所缺的檔案或函式片段，由 Antigravity 補充後再判定。
  6. **設定檔分級呼叫**：依據任務難度明確指定 `~/.codex/` 下對應的設定檔——小幅修改與常規 Review 優先使用 `low.config.toml`（`low`）；一般功能開發使用 `balanced.config.toml`（`medium`）；僅在核心演算法、安全性審查或連續兩次除錯失敗時，才切換至 `deep.config.toml`（`high`）。
  7. **單一任務即結案**：每完成一個獨立小功能的開發與 Review 合併，即結束相關工作階段，避免上下文累積膨脹。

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
    2. 已通過第 5 節依變更類型規定的 Commit 前檢查。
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
  - 涉及程式碼或擴充功能資源（如 `manifest.json`、HTML/CSS、圖示等）時，每次本機 Commit 前，必須執行受影響模組對應的 JS 語法檢查（`node --check`）、Node／Python 單元測試或資源路徑／JSON 檢查，並通過 `git diff --cached --check` 及 UTF-8 無 BOM（文字檔）檢查。
  - 純文件／設定檔變更（如 `.md`、`.codexignore`）須於精準 `git add` 後執行 `git diff --cached --check` 並檢查 UTF-8 無 BOM；修改忽略規則時須驗證匹配結果，修改交接檔時須檢查交接格式。
- **合併進 `main` 前（發布前門檻）**：
  - 涉及程式碼或擴充功能資源時，須執行完整 JS 語法檢查與 Node / Python 單元測試，並由 Antigravity 完成瀏覽器實際載入與冒煙測試。
  - 純文件／設定檔變更（未更動程式碼與擴充功能資源）免執行瀏覽器冒煙測試，須完成上述文件／格式檢查。
  - 所有變更合併前皆須完成 Codex 唯讀 Code Review 並修復待修正清單，並於使用者確認後始得合併。

---

## 6. 環境潔癖與最小改動

- **Python 隔離環境**：專案所需之 Python 相依套件（如 `pypdf`）一律安裝於專案根目錄隔離環境 `.venv/`，嚴禁安裝至系統全域 Python 環境。
- **最小改動原則**：專注於當前任務需求，不擅自重構與任務無關的既有程式碼或格式。
- **檔案潔癖**：所有新增或修改檔案一律使用 **UTF-8（無 BOM）** 編碼；嚴禁將大型暫存檔、測試輸出目錄（`test-output/`）、轉檔輸出或二進位執行檔提交入庫（僅允許極小型的必要測試樣本）。
