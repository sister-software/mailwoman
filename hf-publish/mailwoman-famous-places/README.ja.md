---
license: cc0-1.0
language:
  - en
  - fr
  - es
  - de
  - it
  - pt
  - ru
  - ja
  - zh
  - ar
task_categories:
  - token-classification
  - text-classification
tags:
  - address-parsing
  - geocoding
  - evaluation
  - benchmark
  - wikidata
  - mailwoman
pretty_name: Mailwoman Famous Places Evaluation Set (v0)
size_categories:
  - n<1K
---

<p align="center">
  <a href="./README.md"><img src="https://mailwoman.post/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="https://mailwoman.post/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://mailwoman.post/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://mailwoman.post/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="https://mailwoman.post/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://mailwoman.post/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://mailwoman.post/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://mailwoman.post/img/badges/lang-ja-active.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://mailwoman.post/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# Mailwoman Famous Places 評価セット (v0)

主権国家の首都、世界のランドマーク、および自然地形（国立公園、滝、渓谷、間欠泉）を対象とした、760行の固定された多言語評価ベンチマークです。各項目は最大3つの表層形（英語単独の `en`、英語と国名の `en-country`、現地の文字または言語の `local`）で記述されています。

このデータセットは、[sister-software/mailwoman](https://github.com/sister-software/mailwoman) の `packages/mailwoman/tools/eval-harness/famous-places/famous-places.v0.jsonl` を Parquet 形式でエクスポートしたものです。

- **このセットで評価されたモデル**: [`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us)（`v12.0.0` は 760 件中 668 件が許容範囲内、87.9%）
- **ブラウザデモ**: [`sister-software/mailwoman`](https://huggingface.co/spaces/sister-software/mailwoman)
- **ライセンス**: `CC0-1.0`

## スキーマ

| カラム             | 型                  | 説明                                                                                           |
| ------------------ | ------------------- | ---------------------------------------------------------------------------------------------- |
| `input`            | `string`            | パーサーまたはジオコーダーに渡される生のクエリ文字列                                           |
| `expected_tag`     | `string`            | 主要コンポーネントタグ（首都は `locality`、ランドマークおよび自然地形は `venue`）              |
| `expected_primary` | `string`            | 主要コンポーネントの期待値                                                                     |
| `expected_country` | `string` (nullable) | `form == "en-country"` の場合に期待される `country` コンポーネント                             |
| `components_json`  | `string`            | 期待コンポーネントの正規 JSON オブジェクト（`{"locality": ...}` または `{"venue": ...}`）      |
| `qid`              | `string`            | Wikidata エンティティ識別子（例: `Q64`, `Q243`）                                               |
| `kind`             | `string`            | 選定グループ（`capital`, `landmark`, `national-park`, `waterfall`, `canyon`, `geyser`）        |
| `form`             | `string`            | 表層形（`en`, `en-country`, `local`）                                                          |
| `country`          | `string` (nullable) | ISO 3166-1 alpha-2 国コード                                                                    |
| `lat`              | `float64`           | Wikidata `P625` 緯度（WGS84）                                                                  |
| `lon`              | `float64`           | Wikidata `P625` 経度（WGS84）                                                                  |
| `tolerance_m`      | `int64`             | 評価距離許容誤差（メートル単位。ランドマークは 5,000 m、首都は 15,000 m、自然地形は 50,000 m） |

## 来歴と権利

すべてのエンティティ、多言語ラベル（`rdfs:label`）、国コード（`P297`）、および座標（`P625`）は [Wikidata Query Service](https://query.wikidata.org/) から取得しています。Wikidata は構造化データを **CC0 1.0 Universal** の下でパブリックドメインとして提供しています。`en-country` 表層形に使用する一般的な英語国名は、Mailwoman の ISO 3166-1 国名表層テーブルに由来します。このデータセットには OpenStreetMap、GeoNames、またはプロプライエタリな住所データは一切含まれていません。

## 使用方法

```python
from datasets import load_dataset

ds = load_dataset("sister-software/mailwoman-famous-places", split="test")
print(len(ds), ds[0])
```
