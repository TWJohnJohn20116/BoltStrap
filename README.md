# BoltStrap

> 免管理員權限、開源、可審計的 Windows Roblox 啟動器。
> 多帳號管理、外觀套件（Mod）無損掛載、FFlag 白名單、引擎診斷，全部在一個 Tauri 視窗裡完成。

[![CI](https://github.com/TWJohnJohn20116/BoltStrap/actions/workflows/ci.yml/badge.svg)](https://github.com/TWJohnJohn20116/BoltStrap/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/TWJohnJohn20116/BoltStrap?include_prereleases&label=release)](https://github.com/TWJohnJohn20116/BoltStrap/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

---

## 下載

最新版安裝檔請到 **[GitHub Releases](https://github.com/TWJohnJohn20116/BoltStrap/releases/latest)**：

| 檔案 | 說明 |
| --- | --- |
| `BoltStrap_<version>_x64-setup.exe` | NSIS 安裝檔，推薦一般使用者使用 |
| `BoltStrap_<version>_x64_en-US.msi` | MSI 安裝檔，適合企業大量部署 |

系統需求：Windows 10 1809 以上或 Windows 11（x64）、WebView2 Runtime（Windows 11 內建）。

---

## 核心特色

### 多帳號管理
- 每個帳號的登入 Cookie 以 Windows **DPAPI**（`CryptProtectData`，CurrentUser 範圍）加密後存成 `accounts.enc.json`，明文永不落盤。
- 支援官方登入視窗與 6 位數快速登入碼。
- 多開時自動分配 Mutex / Event 名稱，互不衝突。
- 只有一個帳號時可略過選擇視窗直接啟動。

### 設定檔（Profile）
- 全域設定 + 遊戲專屬設定（以 PlaceId 比對）。
- 每個設定檔可各自指定要套用的 FFlag 與外觀套件，啟動時自動合併。

### 外觀套件（Mod Pack）
- 支援 `.boltpack` 與 Corestrap 的 `Modifications` 資料夾格式。
- 以 **硬連結（hard link）** 掛載，不複製、不佔用額外磁碟空間；失敗時自動安全回退。
- 優先權機制 + 衝突檔案清單，套用前就能看到誰會蓋掉誰。
- 一鍵「還原原版 Roblox」清空所有外觀與 FFlag。

### FFlag 白名單引擎
- **只有白名單內的參數**能寫進 `ClientAppSettings.json`，其餘一律在啟動器端阻擋，不會送到用戶端。
- 白名單內建基準清單（`builtin_allowlist()`），並可從
  `https://raw.githubusercontent.com/TWJohnJohn20116/BoltStrap/main/data/fflag-allowlist.json`
  雲端同步，同步結果快取在 `%LocalAppData%\BoltStrap\cache\fflag_allowlist.json`。
- 離線、斷網、GitHub 掛掉都不影響啟動：一律回退到內建基準或上次成功的快取。
- 每筆參數都附繁體中文白話說明（例：`DFIntTaskSchedulerTargetFps` — 解除 60 FPS 上限）。

### 引擎診斷
- 掃描 `%LocalAppData%\Roblox\GlobalBasicSettings_13.xml`，偵測：
  - `fps_cap_locked` — 幀數被鎖在 60 FPS 以下
  - `fps_cap_conflict` — `FramerateCap` 與 `DFIntTaskSchedulerTargetFps` 互相覆蓋
  - `settings_unreadable` — 設定檔格式損毀、無法解析
- 可修復項目提供一鍵修復，修復前自動備份。
- 診斷訊息全部走 i18n key（`diagnostics.*.title` / `diagnostics.*.description`），支援 zh-TW / zh-CN / en。

### 介面
- 啟動畫面（Splash）、懸浮視窗（Overlay：伺服器地區 / 延遲 / 設定檔 / 遊玩時間）、系統匣常駐、全域快捷鍵。
- 三語系：繁體中文、简体中文、English。
- React 19 + Tailwind CSS 4 + Vite，Rust 端以 `tauri-specta` 產生 TypeScript 型別，前後端契約不會漂移。

---

## 安全紅線（不會做的事）

BoltStrap 的設計前提是「**只做官方用戶端本來就允許的事**」。以下行為在程式碼層面就不存在，也不接受 PR：

1. **不碰記憶體**：不讀寫 Roblox 進程記憶體、不做 `ReadProcessMemory` / `WriteProcessMemory`。
2. **不注入**：不 DLL 注入、不 hook 函式、不改寫用戶端二進位。
3. **不繞過反作弊**：不處理 Hyperion / Byfron，不提供任何規避偵測的手段。
4. **不做自動化操作**：不模擬輸入、不自動點擊、不代打遊戲。
5. **不竊取憑證**：帳號 Cookie 只以 DPAPI 加密存在本機，不上傳任何伺服器；本專案沒有營運伺服器。
6. **不寫白名單外的 FFlag**：任何不在 `data/fflag-allowlist.json` 的參數都會被攔截。
7. **不修改 Roblox 安裝目錄的原始檔案**：外觀套件以硬連結掛載，原版檔案保持不變，可隨時一鍵還原。

換句話說：BoltStrap 是**啟動器**，不是外掛。它幫你省下開多個帳號、手動搬 Mod 檔、翻註冊表找 FFlag 的時間，但不會幫你在遊戲裡取得任何不公平的優勢。

> 使用任何第三方啟動器都可能違反 Roblox 服務條款，帳號風險請自行評估。本專案以 MIT 授權開源，程式碼全部可審計。

---

## 從原始碼建置

### 前置需求
- **Node.js 20+**（CI 使用 LTS）
- **Rust stable**（MSRV 1.90，實測 1.93；使用 `x86_64-pc-windows-msvc` toolchain）
- **Visual Studio Build Tools**（C++ 桌面開發工作負載）
- **WebView2 Runtime**（Windows 11 內建）

### 開發模式

```powershell
git clone https://github.com/TWJohnJohn20116/BoltStrap.git
cd BoltStrap
npm ci
npm run tauri dev
```

### 只驗證前端

```powershell
npm run build      # tsc + vite build，0 error 才算過
```

### 只驗證 Rust

```powershell
cd src-tauri
cargo check --all-targets
cargo test                 # 含 export_bindings，會重新產生 ../src/bindings.ts
cargo fmt --all -- --check
```

### 本機打包

```powershell
npm run tauri build
```

產出位置：`src-tauri/target/release/bundle/nsis/*.exe` 與 `src-tauri/target/release/bundle/msi/*.msi`。

---

## CI / CD

| Workflow | 觸發條件 | 內容 |
| --- | --- | --- |
| [`ci.yml`](.github/workflows/ci.yml) | push / PR 到 `main` | `npm ci` → `npm run build` → `cargo check --all-targets` → `cargo test` → `cargo fmt --check`（windows-latest） |
| [`release.yml`](.github/workflows/release.yml) | push `v*` tag 或手動 dispatch | 用 `tauri-apps/tauri-action@v0` 建置 NSIS `.exe` + WiX `.msi`，並自動建立 GitHub Release |

### 發版流程

```powershell
# 1. 確認版本號：package.json / src-tauri/Cargo.toml / src-tauri/tauri.conf.json 三處一致
# 2. 打 tag 並推送，雲端就會開始編譯
git tag v0.1.0
git push origin v0.1.0
```

### 關於程式碼簽章

`src-tauri/tauri.conf.json` 目前設定 `bundle.createUpdaterArtifacts: false`，
因此雲端 `tauri build` **不需要** `TAURI_SIGNING_PRIVATE_KEY`，不會因為缺少簽章金鑰而失敗。

要啟用自動更新產物時：
1. `npm run tauri signer generate -w ~/.tauri/boltstrap.key` 產生金鑰；
2. 把私鑰內容放進 repo secret `TAURI_SIGNING_PRIVATE_KEY`（與 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`）；
3. 在 `release.yml` 的 `env` 帶入上述兩個 secret，並把 `createUpdaterArtifacts` 改回 `true`。

---

## 專案結構

```
BoltStrap/
├─ src/                      # React 前端
│  ├─ locales/               # zh-TW / zh-CN / en 語系
│  ├─ pages/                 # 首頁 / 帳號 / 設定檔 / 外觀 / 引擎 / 設定
│  ├─ windows/               # main / splash / picker / overlay 四個視窗
│  └─ lib/ipc.ts             # 前端型別與 invoke 封裝
├─ src-tauri/
│  ├─ src/core/              # fflag_engine / diagnostics / mods / accounts ...
│  ├─ src/commands/          # Tauri command 層
│  ├─ src/models/            # serde + specta 型別
│  └─ tauri.conf.json
├─ data/fflag-allowlist.json # 官方 FFlag 白名單（雲端同步來源）
└─ .github/workflows/        # ci.yml / release.yml
```

---

## 授權

[MIT](LICENSE) © BoltStrap Contributors

Roblox 為 Roblox Corporation 的註冊商標。本專案與 Roblox Corporation 無任何隸屬或背書關係。
