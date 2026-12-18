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

# @mailwoman/corpus

郵便住所パーサーの学習用に、文字オフセットでアラインメントされた BIO 系列ラベリングデータセットを構築します。このパッケージは、国別住所アダプター、合成ストレスデータ生成器、ライセンスポリシー検証、およびグローバル住所ソース台帳を単一のパイプラインに統合します。

## インストール

```sh
npm install @mailwoman/corpus
```

## クイックスタート

```ts
import { buildCorpus, RECIPES_BY_NAME, runAdapter } from "@mailwoman/corpus"
import { readAddressSourceRegister } from "@mailwoman/corpus/source-register"
import type { CanonicalRow, LabeledRow } from "@mailwoman/corpus/types"
import { alignRow } from "@mailwoman/corpus/utils"
```

[`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI を使ってデータの取得や合成レシピを実行します。

```sh
mailwoman corpus fetch geonames-postal
mailwoman corpus recipe boundary-stress --count 10000 --out /tmp/boundary-stress.jsonl
```

## サポート対象のソースファミリー

| ソース        | 役割                                                                                 |
| ------------- | ------------------------------------------------------------------------------------ |
| 国の公式台帳  | フランスの BAN、オーストラリアの G-NAF、韓国の Juso などの政府公式住所データセット。 |
| OpenAddresses | 数十の法域にわたる政府公開のアドレスポイントカタログ。                               |
| US NAD        | US National Address Database のレコード。                                            |
| libpostal     | 多言語の街路・地名・郵便コンポーネント辞書。                                         |
| Overture Maps | グローバル住所テーマの抽出データ。                                                   |
| 合成レシピ    | 境界ストレス、語順バリエーション、大文字小文字バリエーションの生成学習行。           |
| OpenStreetMap | シェアアライク非含有ポリシーの下で自動的に除外される任意の ODbL 抽出データ。         |

## 主な機能

- **文字オフセット BIO アラインメント（`alignRow`）：** 正規化後のコピーではなく生の住所文字列に対してコンポーネントのスパンをアラインメントし、失敗した行はノイズのあるラベルを出力せず隔離します。
- **ソースの来歴と役割：** すべての行に `SourceProvenance`（`source`、`source_id`、`corpus_version`、`license`）と明示的な `AddressRole`（物件、郵送先、施設、事業所・診療所、または登記上の本店）を付与します。
- **ライセンスポリシーの適用：** ビルド時に記録済みの SPDX ライセンス式を評価し、`--license-policy share-alike-free` によりシェアアライクまたは曖昧なライセンスの行が学習分割に入る前にブロックします。
- **グローバル住所ソース台帳（`@mailwoman/corpus/source-register`）：** 250 の ISO 法域と数百の候補住所ソースを追跡し、監査可能な `ingestEligibilityProblems()` チェックを提供します。
- **公共施設データの取り込み：** `mailwoman gazetteer build structures` 向けに公式の施設および郵便局リストを供給します。

## 関連パッケージ

- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural) 学習済み住所パーサーモデルを読み込み実行します。
- [`@mailwoman/gazetteer`](https://www.npmjs.com/package/@mailwoman/gazetteer) 行政区画・郵便番号・POI データベースを構築します。
- [`mailwoman`](https://www.npmjs.com/package/mailwoman) 完全な CLI およびパースライブラリを提供します。

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスにより AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) をご覧ください。
