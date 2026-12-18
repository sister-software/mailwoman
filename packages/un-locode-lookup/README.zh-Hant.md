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
