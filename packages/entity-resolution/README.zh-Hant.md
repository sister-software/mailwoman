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
