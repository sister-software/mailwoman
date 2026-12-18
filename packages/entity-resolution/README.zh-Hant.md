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

# @mailwoman/entity-resolution

運用解析後的座標與結構化識別碼，對雜亂的聯絡人與機構資料集進行去重與關聯。匯入表格資料列，透過經校準的評分器執行完整的分塊、評分與分群管線，並將規範實體匯出為 GeoJSON 或互動式地圖。

## 安裝

```sh
npm install @mailwoman/entity-resolution
```

## 快速開始

```ts
import { ingestRows, resolveEntities, toGeoJSON } from "@mailwoman/entity-resolution"

const records = await ingestRows(
	rows,
	{ organization: "Provider Name", address: ["Street Address", "City", "State", "ZIP"] },
	{ geocodeAddress }
)

const { entities, candidatePairs, droppedBlocks } = resolveEntities(records)
const featureCollection = toGeoJSON(entities)
```

將 `geocodeAddress` 傳入 `ingestRows()`，即可在執行分塊前附加座標。`resolveEntities()` 會同步執行，並在使用 `toGeoJSON()` 匯出時略過未地理編碼的實體。

## 管線預設值

- **地理優先分塊** — 結合相鄰擴展的空間網格單元以及規範的地址、電話與電子郵件鍵。
- **校準評分** — 預設內建並啟用預訓練的梯度提升樹模型（`DEDUP_GBT_MODEL`）及其建議 logit 閾值（`DEDUP_GBT_META.recommendedThreshold`），同時支援無標籤 Fellegi-Sunter EM 與詞頻加權。
- **分群與匯出** — 支援單連結或平均連結分群、跨資料集 `reconcile()`、`toGeoJSON()`，以及透過 `toMapHTML()` 產生獨立的 MapLibre HTML。

## CLI 用法

透過 [`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI 執行實體解析：

```sh
mailwoman registry run --sources config.json --out entities.geojson
mailwoman registry run --sources source-a.json --reconcile source-b.json
```

如需較底層的基礎元件，請參閱[記錄比對指南](https://mailwoman.post/guides/match-records)、[`@mailwoman/match`](https://www.npmjs.com/package/@mailwoman/match)、[`@mailwoman/record`](https://www.npmjs.com/package/@mailwoman/record) 與 [`@mailwoman/address-id`](https://www.npmjs.com/package/@mailwoman/address-id)。

## 授權

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可豁免 AGPL 原始碼公開義務 — 請參閱 [mailwoman.post/license](https://mailwoman.post/license)。
