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

# @mailwoman/nuts-lookup

在數毫秒內離線將歐盟範圍內的任意經緯度解析為 Eurostat NUTS 統計區域層級（第 1、2、3 級）。透過本機 `node:sqlite` 資料庫執行點在多邊形內查詢，並可直接整合至 [`@mailwoman/annotations`](https://www.npmjs.com/package/@mailwoman/annotations)。

## 安裝

```sh
npm install @mailwoman/nuts-lookup
```

## 快速開始

從 [Eurostat GISCO](https://ec.europa.eu/eurostat/web/gisco) NUTS GeoJSON 檔案建立 SQLite 查詢資料庫，再透過 CLI 或 Node 查詢：

```sh
npx @mailwoman/nuts-lookup build --geojson NUTS_RG_03M_2021_4326.geojson --out nuts.db
npx @mailwoman/nuts-lookup --db nuts.db -- 52.52 13.405
# {"nuts":{"level1":"DE3","level2":"DE30","level3":"DE300"}}
```

```ts
import { NUTSLookup, makeNUTSAnnotator } from "@mailwoman/nuts-lookup"

using lookup = new NUTSLookup({ databasePath: "nuts.db" })
lookup.explore(52.52, 13.405)
// { level1: "DE3", level2: "DE30", level3: "DE300" }

const annotator = makeNUTSAnnotator(lookup)
```

由於 NUTS 代碼依前綴階層嵌套（`DE3` → `DE30` → `DE300`），`explore()` 會找出最深層的包含多邊形並自動推導出上層層級。超出歐盟 NUTS 涵蓋範圍的座標將回傳 `null`。

## 資料出處

依據 Eurostat GISCO NUTS 邊界檔案建置（行政邊界版權歸 © EuroGeographics 所有）。本套件未附帶任何邊界資料，請從 Eurostat 下載 GeoJSON 檔案以建立資料庫。

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可免除 AGPL 原始碼共享義務 — 請參閱 [mailwoman.post/license](https://mailwoman.post/license)。
