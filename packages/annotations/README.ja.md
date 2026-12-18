<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-active.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/annotations

ジオコードされた任意の座標に、タイムゾーン、UN/LOCODE、NUTS 地域、座標形式（DMS、MGRS、geohash、Maidenhead、Web Mercator）、通貨、国別通話コード、太陽時刻を付与し、ネイティブの camelCase、OpenCage 互換 JSON、または schema.org `Place` JSON-LD へ一括シリアライズします。

## インストール

```sh
npm install @mailwoman/annotations
```

## クイックスタート

```ts
import { composeAnnotators, toOpenCage, toSchemaOrg, type Annotator } from "@mailwoman/annotations"

const flagAnnotator: Annotator = ({ countryCode }) => (countryCode === "US" ? { flag: "🇺🇸" } : {})

const annotate = composeAnnotators([flagAnnotator])
const set = await annotate({ lat: 38.8977, lon: -77.0365, countryCode: "US" })

toOpenCage(set) // { flag: "🇺🇸" }
toSchemaOrg({
	lat: 38.8977,
	lon: -77.0365,
	streetAddress: "1600 Pennsylvania Ave NW",
	locality: "Washington",
	region: "DC",
	postalCode: "20500",
	countryCode: "US",
})
```

## 仕組み

各エンリッチメントプロバイダーは `Annotator` シグネチャ `(input: AnnotatorInput) => Partial<AnnotationSet>` を実装し、自身が担当するフィールドのみを返します。`composeAnnotators()` はすべてのアノテーターを並行実行し、その結果を `emptyAnnotationSet()` にマージするとともに障害を分離するため、例外を送出するプロバイダーがあってもレスポンス全体は壊れません。

すぐに使えるアノテーターは独立したパッケージとして提供されています。

- [`@mailwoman/timezone-lookup`](https://www.npmjs.com/package/@mailwoman/timezone-lookup) — IANA タイムゾーンと UTC オフセット
- [`@mailwoman/nuts-lookup`](https://www.npmjs.com/package/@mailwoman/nuts-lookup) — EU NUTS 統計地域コード
- [`@mailwoman/un-locode-lookup`](https://www.npmjs.com/package/@mailwoman/un-locode-lookup) — UN/LOCODE 貿易・輸送コード
- [`@mailwoman/spatial`](https://www.npmjs.com/package/@mailwoman/spatial) および [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) — 座標投影と国別リファレンスメタデータ

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスでは AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) を参照してください。
