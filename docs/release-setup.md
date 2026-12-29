# 自動發佈與 Chrome 商店送審

## 取得商店識別碼

1. 登入 [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole/)，切換至管理此擴充功能的發佈者。
2. 在 Publisher → Settings（帳戶設定 Account Settings）複製 Publisher ID，填入 `CWS_PUBLISHER_ID`。
3. 開啟既有擴充功能，從項目頁複製 32 碼 Item ID，填入 `CWS_EXTENSION_ID`。

## 建立 OAuth 憑證

1. 在 [Google Cloud Console](https://console.cloud.google.com/) 選擇專案，於 API 和服務 → 程式庫搜尋並啟用 Chrome Web Store API。
2. 在 Google Auth Platform 設定同意畫面與使用者類型。若採測試模式，將商店管理帳號加入測試使用者。
3. 在用戶端 → 建立用戶端選擇「網頁應用程式」，將 `https://developers.google.com/oauthplayground` 加入已授權的重新導向 URI。建立後將用戶端 ID 與密鑰分別記為 `CWS_CLIENT_ID` 和 `CWS_CLIENT_SECRET`。
4. 開啟 [OAuth 2.0 Playground](https://developers.google.com/oauthplayground)，按齒輪，勾選 Use your own OAuth credentials，填入前一步的 ID 和密鑰，選擇 Offline 存取。
5. 在 Step 1 輸入 `https://www.googleapis.com/auth/chromewebstore`，按 Authorize APIs，使用有發佈權限的帳號授權。
6. 在 Step 2 按 Exchange authorization code for tokens，複製 Refresh token 作為 `CWS_REFRESH_TOKEN`。詳見 [Google 官方操作指南](https://developer.chrome.com/docs/webstore/using-api)。

## 設定 GitHub Secrets

在儲存庫 Settings → Secrets and variables → Actions → New repository secret 逐一新增上述五個名稱及對應值。以 [.env.example](../.env.example) 核對名稱，真實憑證只存入 Secrets。

## 本機升版

先確認 main 已同步且工作區乾淨，備妥 Node 22、Python 3.12 與已安裝 pypdf 的 .venv。在儲存庫根目錄分別執行以下指令，將版本換成下一版。

$ `.venv\Scripts\python.exe scripts\release.py 0.2.1 --dry-run`

$ `.venv\Scripts\python.exe scripts\release.py 0.2.1`

帶參數時也可使用 `python scripts/release.py 0.2.1 --dry-run`。互動模式直接執行 `scripts\release.cmd` 並輸入版本。檢查測試、打包結果與 Git 差異後輸入 y，腳本會提交版本變更、建立標籤並原子推送 main 與標籤。若 main 已是 0.2.0 且尚未建立標籤，使用 `.venv\Scripts\python.exe scripts\release.py 0.2.0 --allow-same`。

## 補送 v0.2.0

缺少 Secrets 時仍會建立 GitHub Release。補齊後至 Actions → Release → Run workflow 手動執行 workflow_dispatch，選擇原版標籤 v0.2.0 或對應的 main 提交。選擇 DEFAULT_PUBLISH（核准後自動發佈）或 STAGED_PUBLISH（核准後手動發佈）。

流程會核對提交屬於 main 歷史且標籤指向一致。同名資產僅在 SHA-256 完全相符時沿用補送，雜湊不符會中止且不覆蓋既有資產。請從執行摘要確認送件結果，並至商店後台查看審查進度。

建議在 GitHub Repository Settings 設定保護 v* 標籤的規則，也可將商店 Secrets 放入需核准的 Environment 並讓 publish 工作使用該環境。
