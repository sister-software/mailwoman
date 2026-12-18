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
