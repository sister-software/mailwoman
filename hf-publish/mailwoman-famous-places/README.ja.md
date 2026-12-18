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
