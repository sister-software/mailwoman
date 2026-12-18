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

# @mailwoman/ban

透過法國官方的 Base Adresse Nationale (BAN) 名錄為全法國提供建築屋頂級地址點精度。本套件提供適用於 Mailwoman 地理編碼器的 SQLite 擷取讀取器，以及可從政府開放 CSV 傾印檔案建置國家級資料庫的串流匯入 SDK。

## 安裝

```sh
npm install @mailwoman/ban
```

需要 Node.js `^24.22.3 || >=26.13.1`。

## 快速開始

```ts
import { BANRegionDatabaseProvider } from "@mailwoman/ban"
import { PathBuilder } from "path-ts"

const dataRoot = new PathBuilder("/path/to/mailwoman-data")
using provider = await BANRegionDatabaseProvider.create(dataRoot)

const { addressPoints } = provider.for("FR")
```

在啟動時呼叫一次 `BANRegionDatabaseProvider.create(dataRoot)`，讓提供者非同步探測磁碟上的資料擷取檔，並在地理編碼期間同步回應 `provider.for(country)`。

## 涵蓋範圍與功能

- **涵蓋法國全境：** 依據約 2,600 萬筆官方 BAN 紀錄，涵蓋法國本土（`FR`）及其五個海外省（`GP`、`MQ`、`GF`、`RE`、`YT`）。
- **屋頂與街道雙層級：** 開啟 `address-points-fr.db` 進行精確門牌號碼查詢，並可選擇開啟 `street-centroids-fr.db` 供純街道查詢使用。
- **符合語系的街道鍵值：** 匯出 `banExtractCountryFor`、`streetLocaleForBANCountry` 與 `supportedBANCountries`，確保建置與查詢階段的正規化維持一致。
- **CSV 匯入 SDK：** `@mailwoman/ban/sdk/*` 無需外部資料庫工具即可逐行串流處理以分號分隔的 `adresses-<dept>.csv` 與 `.csv.gz` 傾印檔案，保留 `lieu-dit` 名稱並將輸出資料庫封裝為唯讀。

## 取得 BAN 來源檔案

使用 [`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI 下載最新的各省 CSV 傾印檔案：

```sh
mailwoman corpus fetch ban
```

建置完成的資料庫位於 Mailwoman 地名詞典旁的 `$MAILWOMAN_DATA_ROOT/db/ban/` 目錄下，解析時優先順序高於社群 OpenStreetMap 擷取資料。

## 資料出處標示

本 npm 套件僅散佈程式碼，不包含任何 BAN 資料位元組。BAN 資料由法國政府（`adresse.data.gouv.fr`）依據 **Licence Ouverte / Open Licence 2.0 (Etalab)** 授權條款發佈，允許商業與非商業再利用且無相同方式分享義務。展示由 BAN 資料庫解析的結果時，請顯示以下出處資訊：

> © les contributeurs de la Base Adresse Nationale (adresse.data.gouv.fr)

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可免除 AGPL 原始碼分享義務——請參閱 [mailwoman.post/license](https://mailwoman.post/license)。
