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

# @mailwoman/un-locode-lookup

使用 `node:sqlite` 離線將地點與座標解析為 UN/LOCODE 貿易與運輸地點代碼（`US NYC`、`NL RTM`）。支援依去除附加符號的國家與地名或依最近座標進行比對，並可直接整合至 [`@mailwoman/annotations`](https://www.npmjs.com/package/@mailwoman/annotations)。

## 安裝

```sh
npm install @mailwoman/un-locode-lookup
```

## 快速開始

從 UNECE UN/LOCODE CSV 代碼清單建立 SQLite 資料庫，再透過 CLI 或 Node 查詢：

```sh
npx @mailwoman/un-locode-lookup build --csv code-list.csv --out un-locode.db
npx @mailwoman/un-locode-lookup --db un-locode.db --country NL --name "Rotterdam"
# {"unLocode":"NL RTM"}

npx @mailwoman/un-locode-lookup --db un-locode.db -- 40.7128 -74.0060
# {"unLocode":"US NYC"}
```

```ts
import { UNLocodeLookup, makeUNLocodeAnnotator } from "@mailwoman/un-locode-lookup"

using lookup = new UNLocodeLookup({ databasePath: "un-locode.db" })
lookup.byName("US", "New York") // "US NYC"
lookup.nearest(51.92, 4.48) // "NL RTM"

const annotator = makeUNLocodeAnnotator(lookup)
```

名稱比對不區分大小寫且忽略附加符號。當國家與地名皆存在時，`makeUNLocodeAnnotator()` 會優先嘗試 `byName()`，否則在 `maxKm`（預設 25 公里）範圍內退回使用 `nearest()`。

## 資料出處與條款

代碼清單源自 [UNECE UN/LOCODE](https://unece.org/trade/cefact/unlocode-code-list-country-and-territory) 發佈內容。本套件未附帶任何 UN/LOCODE 資料集副本。在重新散佈或商業使用已建立的資料庫前，請先審閱 UNECE 的發佈條款。

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可免除 AGPL 原始碼共享義務 — 請參閱 [mailwoman.post/license](https://mailwoman.post/license)。
