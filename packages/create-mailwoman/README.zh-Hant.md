<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-active.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# create-mailwoman

只要一行指令即可從空目錄建立可執行的 Mailwoman 專案。提供五個可直接投入正式環境的起始範本，涵蓋瀏覽器 WASM 解析、Docker API、無縫替換地理編碼代理、CRM 去重以及私有 BYOD 地址圖層。

## 快速開始

執行互動式精靈：

```sh
npm create mailwoman
```

或傳入旗標以略過互動提示直接建立專案：

```sh
npm create mailwoman my-app -- --template checkout-browser --yes
```

需要 Node.js 24+（`^24.24 || >=26.15.1`）。

## 範本

| 範本                 | 包含內容                                                                                                                                    |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `checkout-browser`   | 以 [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime) 驅動的 Vite + TypeScript 單欄位瀏覽器地址解析器 |
| `api-docker`         | 適用於 `ghcr.io/sister-software/mailwoman` 的 Docker Compose 架構，內含唯讀資料掛載與冒煙測試腳本                                           |
| `drop-in-proxy`      | 相容於 Nominatim、Photon 或 libpostal 的代理伺服器，附帶影子流量差異比對腳本                                                                |
| `warehouse-dedupe`   | 使用 `mailwoman` 與 `@mailwoman/match` 進行 CSV 與 JSONL CRM 地址批次解析及 Fellegi-Sunter 去重                                             |
| `byod-address-layer` | 私有 SQLite 地址圖層建置工具（`custom-address-points` 與 `os-addressbase`）、OGC API 伺服器，以及選用的 `--with-os` Ordnance Survey 委派    |

產生的起始範本檔案預設採用 `UNLICENSED`，確保腳手架樣板程式碼絕不會將您的應用程式程式碼納入 AGPL 規範。執行階段使用的 Mailwoman 套件仍保有各自的雙重授權。

## CLI 旗標

| 旗標                           | 說明                                                                      |
| ------------------------------ | ------------------------------------------------------------------------- |
| `-t, --template <name>`        | 起始範本名稱                                                              |
| `--adapter <name>`             | `drop-in-proxy` 的代理介面卡（`nominatim`、`photon`、`libpostal`、`all`） |
| `--with-os`                    | 在 `byod-address-layer` 中加入選用的 Ordnance Survey Data Hub 輔助工具    |
| `--pm <manager>`               | 用於安裝相依套件的套件管理工具（`npm`、`yarn`、`pnpm`、`bun`）            |
| `--mailwoman-version <semver>` | 鎖定特定的 Mailwoman 套件版本                                             |
| `-y, --yes`                    | 套用預設值且不顯示互動提示                                                |
| `--install` / `--no-install`   | 執行或略過相依套件安裝                                                    |
| `--force`                      | 寫入非空目標目錄                                                          |
| `--list`                       | 列出可用範本並結束                                                        |
| `-v, --version`                | 輸出版本號並結束                                                          |
| `-h, --help`                   | 輸出說明資訊並結束                                                        |

## 後續步驟

建立專案架構後，進入新專案目錄並啟動該範本的入口指令：

```sh
# checkout-browser
cd my-app && npm run dev

# api-docker
cd my-app && cp .env.example .env && node scripts/pull-data.mjs && docker compose up -d

# drop-in-proxy
cd my-app && npm run start:libpostal

# warehouse-dedupe
cd my-app && npm run dedupe

# byod-address-layer
cd my-app && npm run build:custom:dry
```

## 授權

採 `MIT` 授權（詳見 [`LICENSE`](./LICENSE)）。產生範本所安裝的 Mailwoman 執行階段套件仍採 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權——詳見 [mailwoman.post/license](https://mailwoman.post/license)。
