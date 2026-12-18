---
license: agpl-3.0
language:
  - ja
  - ko
  - zh
library_name: onnxruntime
pipeline_tag: token-classification
tags:
  - address-parsing
  - ner
  - token-classification
  - sequence-tagging
  - onnx
  - mailwoman
  - japanese
  - korean
  - chinese
  - geocoding
metrics:
  - accuracy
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

# Mailwoman — ニューラル住所パーサー（CJK：日本語・韓国語・中国語）

Mailwoman モデルファミリーの文字単位パスを担うモデルです。1 つの ONNX グラフ（`v0.0.3`、`v8-cjk-regs` ステップ 8,000）、固定の 4,451 文字語彙、および日本・韓国・台湾・中国の住所向け 49 ラベル BIO ヘッドを備えています。npm では `@mailwoman/neural-weights-cjk` として公開され（`mailwoman@12.0.0` と同期）、Node.js 環境では `@mailwoman/neural`（`onnxruntime-node`）上で動作します。ラテン文字・キリル文字・アラビア文字・インド系文字・CJK を単一モデルでブラウザ推論する場合は、統一グローバル byte-stem モデル（`sister-software/mailwoman-en-us` `model.mwn1`）を `WebNeuralWASMRunner` とともに使用してください。

- **ライブブラウザデモ（解析専用）**: https://huggingface.co/spaces/sister-software/mailwoman
- **フルジオコーダーと地図**: https://earth.mailwoman.post
- **ドキュメント**: https://mailwoman.post/docs
- **ソースコード**: https://github.com/sister-software/mailwoman
- **ラテン文字およびグローバル向けモデル**: [`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us)
- **ライセンス**: `AGPL-3.0-only OR LicenseRef-Commercial`（[`LICENSE`](./LICENSE) を参照）

## 使い方

### Node.js

```sh
npm install mailwoman @mailwoman/neural-weights-cjk
```

```js
import { NeuralAddressClassifier } from "@mailwoman/neural"

const classifier = await NeuralAddressClassifier.loadFromWeights({ locale: "ja-JP" })
await classifier.parseJSON("東京都千代田区丸の内1丁目9-1")
// { prefecture: "東京都", municipality: "千代田区", district: "丸の内", block: "1丁目", house_number: "9-1" }
```

SentencePiece トークナイザーは使用しません。エンコーダーは Unicode コードポイントごとに 1 ユニットを出力し、`char-vocab.json` 上で前後 ±3 文字のコンテキストウィンドウを付与します。グラフの入力は `char_ids`（`int64`、`batch × sequence × 7`）と `attention_mask`（`int64`、`batch × sequence`）、出力は `logits`（`batch × sequence × 49`）です。

## モデル詳細

| 項目           | 値                                                                         |
| -------------- | -------------------------------------------------------------------------- |
| カード版数     | `0.0.3`（`v8-cjk-regs`、seed 42、ステップ 8,000、npm `12.0.0` に同梱）     |
| アーキテクチャ | Transformer エンコーダー（`h=384`、4L、6H、`ffn=1536`）、64-d 文字埋め込み |
| パラメータ数   | 7,551,857                                                                  |
| 語彙           | 4,451 文字（`<pad>` 0、`<unk>` 1、コードポイント順）                       |
| 最大ユニット数 | 96                                                                         |
| 出力ラベル     | 49（`O` 1 種 + 24 BIO タグ × 2）、ラベルセット `stage3-cjk`                |
| 精度           | fp32（31,201,690 バイト / 29.8 MiB）                                       |
| モデル MD5     | `a876d99a1ce90faf1b3be5ab17ada97b`                                         |
| 語彙 MD5       | `0fa613bcf93677f129e08f993bdf02c2`                                         |
| ONNX opset     | 18                                                                         |

このラベルセットは、ラテン系の `stage3` タグに日本の階層（`prefecture`、`municipality`、`district`、`block`、`sub_block`、`building_number`、`building_name`）と中国の組織階層（`locality_unit`）を追加したものです。

## 学習と評価

スクラッチから学習（`v8-cjk-regs`、seed 42、8,000 ステップ、batch 256、bf16、cosine）を行いました。学習データは、Overture Maps の住所から 5 種類の表記（郵便表記、算用数字の丁目、ハイフン省略形、区画指定子付き表記、市区町村かな読み）で生成した日本データ 2,000,000 行、韓国の国家道路名住所レジストリ（주소DB）から 7 種類の表記（公式表記、建物名付き、동 なし、郵便番号先頭、短縮行政区、空白なし、地番表記）で生成した韓国データ 2,000,000 行、Overture Maps の住所から 5 種類の表記（公式表記、村里 なし、空白区切り、縣市 なし、階数ユニット付き）で生成した台湾データ 2,000,000 行、学習前に各レジストリと突合した 3 つの行政レジストリ（韓国許認可、台湾企業登記、日本法人番号）由来の型付き事業所住所 1,666,000 行、および中国の組織単位 126 行です。韓国および台湾の住所では既存の BIO タグを再利用し、시/도 と 縣市 を `region`、시군구 と 鄉鎮市區 を `subregion`、읍면동/리 と 村里 を `dependent_locality`、道路・街路名を `street`、建物番号・番地を `house_number`、階数・枝番を `unit` に割り当てています。

| 評価ボード                                                                                          |                          結果 |
| --------------------------------------------------------------------------------------------------- | ----------------------------: |
| 日本ボード（20,000 行、ホールドアウト 82 市区町村）：15 km 以内のネイティブ表記許容率               |                        0.9954 |
| 日本タグ別スパン完全一致：prefecture / municipality / district / house_number                       | 1.000 / 0.997 / 0.989 / 0.990 |
| 韓国ボード（20,000 行、ホールドアウト 26 시군구）：region / subregion / dependent_locality 完全一致 |         1.000 / 0.998 / 0.998 |
| 韓国ボード：street / house_number / postcode 完全一致                                               |         0.999 / 1.000 / 1.000 |
| 台湾ボード（20,000 行、ホールドアウト 28 鄉鎮市區）：region / subregion / street / house_number     | 1.000 / 1.000 / 0.999 / 0.999 |
| 日本法人番号レジストリボード（3,193 型付き行）：district / building_name / house_number             |         0.983 / 0.988 / 0.984 |
| 韓国許認可レジストリボード（3,522 型付き行）：dependent_locality / house_number / venue             |         0.999 / 0.999 / 0.973 |
| 中国ボード（14 行）：`locality_unit` スパン完全一致                                                 |                         13/14 |

中国語サブセットはデータ供給が限られたオーバーレイ（ラベル付きデータ計 126 行）です。この数値は一般的なベンチマーク主張ではなく観測値として報告しています。評価レポートはリポジトリの `docs/records/evals/` に格納されています。

## ファイル一覧

| ファイル          | 用途                                                |
| ----------------- | --------------------------------------------------- |
| `model.onnx`      | `char_ids` と `attention_mask` を受ける分類器グラフ |
| `char-vocab.json` | 固定の 4,451 文字語彙                               |
| `model-card.json` | ランタイムが参照する機械可読モデルカード            |
| `LICENSE`         | デュアルライセンス全文                              |
| `PROVENANCE.json` | 成果物ダイジェストと記録済み学習帰属情報            |

## 出典表示

Japanese address data © Overture Maps Foundation contributors (Addresses theme, under upstream register terms); administrative names from Who's On First. Japanese corporate-number register from 国税庁 法人番号公表サイト (National Tax Agency, Corporate Number Publication Site); the three published fields are free for anyone to use under the site's 利用規約.

Korean road-name address data (주소DB) from 행정안전부 (Ministry of the Interior and Safety), 도로명주소 (juso.go.kr), under 공공누리 제1유형 (KOGL Type 1). That license requires attribution and permits commercial use, derivatives, and redistribution. Korean permit registry from 행정안전부, 지방행정인허가데이터 (localdata.go.kr), 이용허락범위 제한 없음.

Taiwanese address data © Overture Maps Foundation contributors (Addresses theme, Overture release 2026-06-17.0), from OpenAddresses under the 政府資料開放授權條款－第1版 (Open Government Data License, Taiwan, v1.0). That license requires this attribution:

- New Taipei City Government Civil Affairs Bureau
- Taichung City Government Civil Affairs Bureau
- Kaohsiung City Government Civil Affairs Bureau
- Taipei City Government Civil Affairs Bureau
- Taoyuan City Government Civil Affairs Bureau
- Tainan City Government Civil Affairs Bureau
- Changhua County Government Civil Affairs Office
- Pingtung County Government
- Yunlin County Government
- Hsinchu County Civil Affairs Office
- Miaoli Civil Affairs Office
- Hsinchu City Civil Affairs Office
- Keelung City Government Civil Affairs Bureau
- Penghu County Government
- Kinmen County Civil Affairs Office

Taiwanese company register from 經濟部商業發展署 (Ministry of Economic Affairs, Administration for Commerce Development) under the same license.

## ライセンス

本モデルは **`AGPL-3.0-only OR LicenseRef-Commercial`** のデュアルライセンスで提供されます。Hugging Face の YAML メタデータでは単一の主ライセンス識別子（`license: agpl-3.0`）のみ指定可能ですが、Nirrius LLC (d/b/a Sister Software) が提供する商用ライセンスの選択肢も [`LICENSE`](./LICENSE) に記載のとおり適用されます。

- オープンソース条項: https://github.com/sister-software/mailwoman/blob/main/LICENSE.md
- 商用条項: https://mailwoman.post/license/terms/commercial-2027-01
