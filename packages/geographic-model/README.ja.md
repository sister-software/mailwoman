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

# @mailwoman/geographic-model

検証可能な来歴（プロヴェナンス）を備えた安定した地理的概念、アクティビティのアフォーダンス、および外部語彙マッピングをモデル化します。決定論的な O(1) ルックアップ成果物にコンパイルされ、ランキングの重みがセマンティクスに混入することはありません。

## インストール

```sh
npm install @mailwoman/geographic-model
```

## クイックスタート

パッケージ同梱のコンパイル済みモデルを読み込み、概念、上位概念、および外部マッピングを直接照会します。

```ts
import { createGeographicModelIndex, toConceptID } from "@mailwoman/geographic-model"
import { readCompiledGeographicModel } from "@mailwoman/geographic-model/packaged"

const model = await readCompiledGeographicModel()
const index = createGeographicModelIndex(model)

const pharmacy = toConceptID("pharmacy")
index.concept(pharmacy) // ConceptRecord
index.ancestorsOf(pharmacy) // ["establishment", "healthcare_facility", "place"]
index.derivedFactsAbout(pharmacy) // inherited and derived facts with full input provenance
```

## スキーマとコンパイラ

クエリ時のグラフ探索を一切行わずに、独自の地理モデルドキュメントを検証およびコンパイルできます。

- `validateGeographicModelDocument(input)` と `parseGeographicModelDocument(input)` は、構造、テーブル間の参照、`isA` の循環、および逆関係の相互性を検査し、すべての問題を JSONPath の位置付きで報告します。
- `compileGeographicModel(input)` は推移的な `isA` 継承閉包を具象化し、各派生ファクトを生成したすべての入力を記録します。
- `serializeCompiledModel(model)` は、キーをコードポイント順に並べ替えた正規かつバイト単位で同一の JSON を出力します。
- `@mailwoman/geographic-model/load` の `loadGeographicModelDirectory(root)` は、JSON ソースファイルのディレクトリを 1 つの検証済みドキュメントに統合します。

オーサリングされた概念、ソース観測、および派生ファクトにはそれぞれ独立したブランド付き識別子型が使用され、数値スコアフィールドは除外されているため、世界知識と学習済みランキングモデルが明確に分離されます。

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスでは AGPL のソースコード公開義務が免除されます。詳細は [mailwoman.post/license](https://mailwoman.post/license) をご覧ください。
