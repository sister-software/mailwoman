<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-1d40bc?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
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

需要 Node.js 24+（`^24.22.3 || >=26.13.1`）。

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

採 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可豁免 AGPL 的原始碼公開義務——詳見 [mailwoman.post/license](https://mailwoman.post/license)。
