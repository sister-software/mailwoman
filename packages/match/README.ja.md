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

# @mailwoman/match

組み合わせ可能な**ブロッキング・スコアリング・クラスタリング**のプリミティブを用いて、不揃いなデータセット間のレコードを照合・重複排除します。解決済み座標を名称や識別子と併せて比較するため、住所文字列が異なる場合でも同一地点のレコードを関連付けられます。

## インストール

```sh
npm install @mailwoman/match
```

## クイックスタート

```ts
import {
	DEFAULT_DISTANCE_LEVELS,
	block,
	cluster,
	distanceComparison,
	exactKey,
	geoCellKey,
	scorePair,
	similarityComparison,
} from "@mailwoman/match"

const { pairs } = block(records, [geoCellKey((r) => r.coordinate), exactKey((r) => r.postalCode)])

const model = {
	lambda: 0.01,
	comparisons: [
		distanceComparison({ name: "distance", extract: (r) => r.coordinate, levels: DEFAULT_DISTANCE_LEVELS }),
		similarityComparison({
			name: "name",
			extract: (r) => r.name,
			levels: [
				{ label: "exact", minSimilarity: 1, m: 0.8, u: 0.01 },
				{ label: "high", minSimilarity: 0.88, m: 0.15, u: 0.03 },
				{ label: "different", minSimilarity: 0, m: 0.05, u: 0.96 },
			],
		}),
	],
}

const links = pairs.map(([a, b]) => ({ a, b, weight: scorePair(model, a, b).weight }))
const groups = cluster(records, links, { threshold: 2, linkage: "average" })
```

## パイプラインの段階

- **ブロッキング** — `block()`、`geoCellKey()`、`exactKey()`、`conjunction()` が重複排除済みの候補ペアを生成し、過大なブロックを `droppedBlocks` として通知します。
- **スコアリング** — `scorePair()`、`decide()`、`jaroWinkler()`、`nameSimilarity()`、`distanceComparison()`、`spatialComparison()` がフィールドごとの Fellegi-Sunter 対数尤度重みと一致確率を計算します。
- **ラベル不要のキャリブレーション** — `estimateParameters()` が EM アルゴリズムで `m`/`u` 重みを推定し、`buildTermFrequencyTable()` + `withTermFrequency()` が希少な値の重みを自動的に引き上げます。
- **クラスタリングと学習モデル** — `cluster()` は Union-Find（`"single"`）および平均連結法（`"average"`）に対応し、`representative()` が代表レコードを選択し、`trainGBT()` + `gbtScore()` が軽量な勾配ブースティング決定木を提供します。

これらのプリミティブ上に構築された CSV から GeoJSON への既製パイプラインには [`@mailwoman/entity-resolution`](https://www.npmjs.com/package/@mailwoman/entity-resolution) をご利用ください。決定的な完全一致結合には [`@mailwoman/address-id`](https://www.npmjs.com/package/@mailwoman/address-id)、フィールド正規化には [`@mailwoman/record`](https://www.npmjs.com/package/@mailwoman/record) と組み合わせて使用できます。

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスで提供されています。商用ライセンスでは AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) をご覧ください。
