<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-1d40bc?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/zoning

任意の座標におけるアイルランドの地方自治体が採択した用途地域計画（ゾーニング計画）を検索します。本パッケージは、H3 インデックス付き SQLite リーダーと `zoning-ireland.db` 向けのローカルビルドパイプラインを提供し、各自治体の法定ゾーンコード原文、全国の Generalised Zoning Type 対照コード、計画メタデータ、および有効期間を返します。

## インストール

```sh
npm install @mailwoman/zoning
```

Node.js `^24.22.3 || >=26.13.1` が必要です。

## クイックスタート

```ts
import { ZoningLookup } from "@mailwoman/zoning"

using lookup = new ZoningLookup({
	databasePath: "/path/to/zoning-ireland.db",
})

const reading = lookup.lookup(53.3498, -6.2603)

if (reading.kind === "designated") {
	for (const zone of reading.designations) {
		console.log(zone.jurisdiction.name, zone.localCode, zone.crosswalk?.code, zone.plan.validTo)
	}
}
```

## 主な機能

- **存在のみに基づく読み取り（`designated` と `unknown`）:** 採択済み計画のポリゴンが 1 つ以上その地点を含む場合は `designated` を、それ以外の場合は `unknown` を返します。ポリゴンが存在しないことは、土地が非指定であることを意味しません。明示的に非指定とされたポリゴンのみが `unzoned: true` を設定します。
- **自治体コード原文とポリゴン単位の対照コード:** 1 つの自治体コードがポリゴンごとに複数の汎用タイプへ対応し得るため、各自治体の法定 `localCode` を全国共通の `IE-GZT` 汎用コード（`crosswalk`）と併せて保持します。
- **完全な計画メタデータと重複情報:** Local Area Plan が Development Plan に重なる場合、重複するすべてのポリゴンを `plan.level`（`DP`、`LAP`、`SDZ`）、`validFrom`、`validTo`、`currentPlan` とともに返します。
- **アイルランド全域のカバレッジ:** 全国版 MyPlan.ie エクスポートから、アイルランド共和国の 31 地方自治体のうち 30 自治体を収録しています（Donegal County Council は公開エクスポートに含まれていません）。

## データベースのビルド

[`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI を使って `zoning-ireland.db` をローカルでビルドおよび検証します。

```sh
# Build the national layer from the published MyPlan.ie export
mailwoman gazetteer build zoning

# Verify against the Department's live feature service
mailwoman gazetteer build zoning --verify
```

## データのライセンスと出典

本 npm パッケージはコードのみを配布します。ビルドされた `zoning-ireland.db` データベースは**ローカルビルド専用**（`tier: build-local`、`license: NOASSERTION`）であり、MyPlan.ie および `data.gov.ie` の公開表記が第三者の著作権（`© Tailte Éireann. All rights reserved. License No. 2023/OSi_NMA_073`）を参照しているため再配布されません。

Department of Housing, Local Government and Heritage は、Generalised Zoning Types データが地方自治体の法定ゾーニングの法的定義ではないことを明記しています。法的拘束力のあるゾーニング範囲は必ず該当する地方自治体に直接確認してください。

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスで提供されます。商用ライセンスでは AGPL のソースコード公開義務が免除されます。詳細は [mailwoman.post/license](https://mailwoman.post/license) を参照してください。
