---
license: agpl-3.0
language:
  - en
  - fr
  - de
  - es
  - it
  - pt
  - nl
  - pl
  - ru
  - ar
  - hi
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
  - webassembly
  - mailwoman
  - byte-cnn
  - crf
  - geocoding
datasets:
  - sister-software/mailwoman-osm-training-extract
metrics:
  - accuracy
  - f1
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

# Mailwoman — ニューラル住所パーサー (v12.6.0)

Mailwoman は、Node.js では `onnxruntime-node` を介して、ブラウザおよび Cloudflare Workers では Mailwoman の Rust 製 `wasm32-simd128` カーネル（`neural-infer-simd.wasm`）を介して動作する、キャリブレーション済みの検索拡張郵便住所パーサーです。リリース `v12.6.0`（`v9.4.0-bytestem-global-v094-s42`、シード 42、ステップ 80,000）は、ラテン文字、キリル文字、アラビア文字、インド系文字、および 7 つすべての CJK コーパス（日本、韓国、台湾、中国）で学習された統合グローバル・マルチスケール byte-CNN ステムモデルです。`v0.9.3-compact` を拡張し、再構築した南アジアの台帳抽出データ（`rendered-pk-register` および `rendered-bd-register`）、新規の `rendered-vn-register`、および 35 か国にわたる `fragment-street-locality` を追加しつつ、2 次元路線番号チャネル（`route.rca1`）、CC0 QRank ソフトターゲット結果教師あり学習、`street-type-lexicon-v4.json`、および `de-de`、`es-es`、`it-it` の郵便番号アンカーバイナリを維持しています。npm では `@mailwoman/neural-weights-en-us@12.6.0` として公開されています（Mailwoman のロケールオーバーレイ間で共有されるベースグローバル重みグラフ）。

- **ライブブラウザデモ（解析専用）**: https://huggingface.co/spaces/sister-software/mailwoman
- **完全なジオコーダーと地図**: https://earth.mailwoman.post
- **ドキュメント**: https://mailwoman.post/docs
- **ソースコード**: https://github.com/sister-software/mailwoman
- **npm パッケージ**: [`mailwoman`](https://www.npmjs.com/package/mailwoman)、[`@mailwoman/neural-weights-en-us`](https://www.npmjs.com/package/@mailwoman/neural-weights-en-us)
- **ライセンス**: `AGPL-3.0-only OR LicenseRef-Commercial`（[ライセンス](#ライセンス)セクションおよび [`LICENSE`](./LICENSE) を参照）

## 使い方

### Node.js

```sh
npm install mailwoman @mailwoman/neural-weights-en-us
```

```js
import { AddressParser } from "mailwoman"

const parser = await AddressParser.create()
const result = await parser.parse("350 5th Ave, New York, NY 10118")
console.log(result.components)
```

### ブラウザ（Rust `wasm32-simd128` カーネル、Hugging Face から直接読み込み）

```js
import { decodeAsJSON } from "@mailwoman/core/decoder"
import { loadNeuralClassifierFromURLs } from "@mailwoman/neural/web/loader"

const base = "https://huggingface.co/sister-software/mailwoman-en-us/resolve/main"
const { classifier, release } = await loadNeuralClassifierFromURLs({
	modelURL: `${base}/model.mwn1`,
	modelCardURL: `${base}/model-card.json`,
	postcodeBinaryURLs: [`${base}/postcode-us.bin`],
	postcodePrefixURLs: [`${base}/postcode-prefix-us.bin`],
	pairIndexURLs: [`${base}/pair-index-us.bin`],
	country: "US",
})

const tree = await classifier.parse("350 5th Ave, New York, NY 10118")
console.log(decodeAsJSON(tree))
await release()
```

ローダーは `model.onnx` と同じ場所にある `crf-transitions.json`、`semi-crf-transitions.json`、`anchor-lexicon-v1.json`、`country-surface-lexicon-v1.json`、`street-type-lexicon-v4.json`、および `locality-surface-lexicon-v7.json` を読み込みます。

## モデル詳細

| 項目               | 値                                                                                                                                                                                                                                              |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| リリースバージョン | `12.6.0` (`v9.4.0-bytestem-global-v094-s42`, seed 42, step 80,000)                                                                                                                                                                              |
| アーキテクチャ     | マルチスケール byte-CNN ステム（ウィンドウ 32、最大長 128）+ 8 層 RoPE/RelPos エンコーダー（`h=512`、`8H`、`ffn=1536`）+ 第 2 層 10 ファミリー SMEAR LoRA+FiLM 条件付け + 2 次元路線番号チャネル（`route.rca1`）                                |
| 出力ヘッド         | 49 タグ統合 BIO ヘッド、結合線形鎖 CRF（`crf-transitions.json`、デフォルトの Viterbi デコーダー）、セミマルコフスパンヘッド（`semi-crf-transitions.json`、オプトイン）、58 体系住所システムヘッド、および CC0 QRank 教師あり 6 クラス結果ヘッド |
| トークナイザー     | 不要（UTF-8 コード単位ウィンドウ上の `encoder: "byte-stem"`）                                                                                                                                                                                   |
| 量子化             | ONNX int8 動的量子化、opset 17                                                                                                                                                                                                                  |
| Int8 サイズ        | 22,989,408 バイト (21.9 MiB)                                                                                                                                                                                                                    |
| FP32 サイズ        | 90,623,521 バイト (86.4 MiB)                                                                                                                                                                                                                    |
| Int8 MD5           | `6ee0bf2f1be5ced46854522a35051d41`                                                                                                                                                                                                              |
| Int8 SHA-256       | `fa1ed5327e8ebee8a9c2eacc171dd259570cd9d88b8baeabd09ce26bf4d9e54e`                                                                                                                                                                              |
| 学習コーパス       | `v0.9.4-compact`（203 ソースにわたる 66,612,660 行、エポック 0 で 194 ソースおよび 247 承認国を抽出）、バッチサイズ 512 で 80,000 ステップ、コサインスケジュール、スクラッチから学習                                                            |
| 来歴               | 実行 `mwrun_88596073f409adcce86edc52`、来歴 `mwprov_f8578f98f7556153f456a6ee`（親 fp32 `mwprov_570fabbfa37f2bfec8148f63`）、グラント `mtg_88553b5da439d4f8dc6c584a`                                                                             |

## ラベルセット

モデルは 49 個の BIO ラベル（`O` および 24 コンポーネントにわたる `B-`/`I-`）を出力します：

`country`, `region`, `locality`, `dependent_locality`, `postcode`, `subregion`, `cedex`, `venue`, `street`, `house_number`, `street_prefix`, `street_suffix`, `unit`, `po_box`, `intersection_a`, `intersection_b`, `prefecture`, `municipality`, `district`, `block`, `sub_block`, `building_number`, `building_name`, `locality_unit`.

## 評価

以下のすべての測定値は、出荷版 `12.6.0`（int8）を公開版 `12.2.0`（int8 byte-stem）と比較評価したものです。

### リリース要件 v24 確認セット（20,464 件の検証済み未知データ行）

- Lean 4 `mw-verify-verdict` 証明書を検証済み（`outcome: pass`、17 項目中 17 項目合格、0 項目不合格、既知重複 10 行を除外）
- 対象 9 か国の等重み完全一致解析率（8,623 件の検証済み未知データ行）: **98.07%**（12.2.0 の 98.07% に対し −0.00 pp、95% Bonferroni 信頼区間 [−0.39, +0.39]、`pass`）
- ジオコード結果（8,623 件の検証済み未知データ行）: **85.95%**（12.2.0 の 86.06% に対し −0.11 pp、95% Bonferroni 信頼区間 [−0.42, +0.19]、`pass`）
- 検証済み未知確認データ全 20,464 行における全体の完全一致解析率: **99.19%**（20,299 / 20,464 対 12.2.0 の 99.22% / 20,304、修正 19 件・劣化 24 件）

| チェック / 国                   | 12.2.0 → 12.6.0 |  行数 |
| ------------------------------- | --------------: | ----: |
| 米国 (`country-US`)             |   96.5% → 96.5% | 1,000 |
| イタリア (`country-IT`)         |   98.5% → 98.6% | 1,000 |
| インド (`country-IN`)           |   92.4% → 93.2% |   632 |
| スペイン (`country-ES`)         |   95.6% → 94.7% | 1,000 |
| フランス (`country-FR`)         |   99.9% → 99.9% | 1,000 |
| ドイツ (`country-DE`)           |   99.9% → 99.9% | 1,000 |
| GB / AU                         | 100.0% → 100.0% | 2,000 |
| ニュージーランド (`country-NZ`) |   99.8% → 99.8% |   991 |
| PO Box / CEDEX                  | 99.90% → 99.90% | 4,000 |
| Venue + Unit                    | 99.60% → 99.49% | 1,762 |
| Country Token                   | 99.96% → 99.94% | 5,079 |
| Postal Unit                     | 99.90% → 100.0% |   956 |

### プロモーションバッテリー (`v9.0.0-base`) および付随バッテリー

- 下限基準の達成: **18 / 18**（`fr.postcode` **99.9%** 対 98.8% 下限、`us.micro` **90.0%**、`us.postcode` **98.1%**、`us.locality` **91.0%**、`us.region` **93.4%**、`us.street` **79.4%**）
- 摂動・乱雑住所ベンチマーク（`arena.perturb`、403 行）: **88.0%**
- フランス語の単独通り名の保持率（`fr.bare_street_intact`）: **100.0%**
- 有名地点ベンチマーク（[`sister-software/mailwoman-famous-places`](https://huggingface.co/datasets/sister-software/mailwoman-famous-places)、760 クエリ）: **743 / 760**（97.76%、`Eldgjá` および `Астана` で +2 修正、回帰 0 件）
- ペア比較回帰テスト群（`1,341` 件）: **1,117 / 1,341**（集計対象 `1,023 / 1,085` および追跡対象 `94`、`12.2.0` の `1,111 / 1,341` に対し純増 **+6**）
- ペア比較 Option 2 ターゲットパネル（`PK`、`VN`、`BD`、`S8_street_no_hn`、`n = 1,958`）: `<= 100 m` **53.06% → 55.06%**（`+70 / −31`）、`<= 1 km` **74.16% → 77.17%**（`+98 / −39`；`PK` Tier A1 `+5.50 pp`、`S8_street_no_hn` `+4.29 pp`）、`<= 5 km` **82.38% → 84.32%**

## 既知の制限事項

- **12.2.0 に対する v24 確認セットの報告済み低下項目（すべて登録済み閾値内）**: `country-ES` の完全一致解析は 95.60% から 94.70% へ変化（主に `es-navarra` の 96.88% から 94.06% への変化によるもので、劣化 9 件・修正 0 件；`ES` ジオコードは 92.60% から 92.70% へ向上）、ヒントなし `IN` ジオコードは 80.54% から 79.11% へ変化（632 行で −1.42 pp、一方ヒント付き `IN` 完全一致解析は 92.41% から 93.20% へ向上）、`venue_unit` は 99.60% から 99.49% へ変化（1,762 行中 3 件修正 / 5 件劣化）、`country_token` は 99.96% から 99.94% へ変化（5,079 行中 0 件修正 / 1 件劣化）。
- **単独の通り名および都市・地域の同形異義語**: `Unter den Linden` や `Zurich, Switzerland` のような文脈のない短い文字列では、`street`/`locality`/`region` ラベルが入れ替わることがあります。
- **中国語・日本語・韓国語の住所**: `12.6.0` は `@mailwoman/neural-weights-cjk` を必要とせず、統合 `byte-stem` グラフ上でネイティブの JP、KR、TW、CN 住所を直接解析します。

## ファイル一覧

| ファイル                                                         | 用途                                                                                     |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `model.onnx`                                                     | Int8 動的量子化 byte-stem ONNX 分類器                                                    |
| `model-card.json`                                                | 機械可読モデルカード（`labels`、`requires`、`address_systems`、`outcomes`、`files_md5`） |
| `crf-transitions.json`                                           | Viterbi デコーディング用線形鎖 CRF 遷移行列                                              |
| `semi-crf-transitions.json`                                      | オプトインのスパンデコーディング用セミマルコフ CRF 遷移行列                              |
| `grammar-families.json`                                          | SMEAR LoRA+FiLM 条件付け用文法ファミリーテーブル                                         |
| `anchor-lexicon-v1.json`                                         | ガゼティアアンカー・ソフトフィードレキシコン                                             |
| `country-surface-lexicon-v1.json`                                | 国名表層・ソフトフィードレキシコン                                                       |
| `street-type-lexicon-v4.json`                                    | 通り種別根拠レキシコン                                                                   |
| `locality-surface-lexicon-v7.json`                               | 地域名表層根拠レキシコン                                                                 |
| `postcode-us.bin`, `postcode-prefix-us.bin`, `pair-index-us.bin` | 米国検索ソフトフィードバイナリ                                                           |
| `LICENSE`                                                        | 完全なデュアルライセンス通知および学習データ帰属表示                                     |
| `PROVENANCE.json`                                                | アーティファクトダイジェスト、帰属エントリ、および記録されたギャップ                     |

## 学習データおよび ODbL 1.0 オファー

学習コーパス `v0.9.4-compact` は、オープンな国家住所台帳、OpenAddresses サブセット、BAN (Licence Ouverte 2.0)、OS Open Names (OGL-UK-3.0)、TIGER/Line（米国パブリックドメイン）、Who's On First、Overture Maps、日本・韓国・台湾の公的住所および法人台帳（`overture-jp`、`houjin-jp`、`juso-kr`、`localdata-kr`、`overture-tw`、`gcis-tw`）、中国の組織単位パターン（`coarse-placer-cn-units`）、再構築した南アジア・東南アジアの台帳抽出データ（`rendered-pk-register`、`rendered-bd-register`、`rendered-vn-register`）、35 か国にわたる `fragment-street-locality`、および OpenStreetMap 抽出データを組み合わせています。ソースごとの完全な帰属表示は [`LICENSE`](./LICENSE) および [`PROVENANCE.json`](./PROVENANCE.json) に記載されています。

- **OpenStreetMap 帰属表示**: © OpenStreetMap contributors、[Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/) のもとでライセンスされています。
- **ODbL 1.0 section 4.6(a) オファー**: OpenStreetMap 由来の学習用抽出データは、機械可読な Parquet 形式で [`sister-software/mailwoman-osm-training-extract`](https://huggingface.co/datasets/sister-software/mailwoman-osm-training-extract) に公開されています。

## ライセンス

このモデルは **`AGPL-3.0-only OR LicenseRef-Commercial`** のデュアルライセンスです。Hugging Face の YAML メタデータは単一の主要ライセンス識別子（`license: agpl-3.0`）のみを受け付けますが、Nirrius LLC (d/b/a Sister Software) が付与する商用ライセンスオプションは [`LICENSE`](./LICENSE) に記載のとおり適用されます。

- オープンソース条件: https://github.com/sister-software/mailwoman/blob/main/LICENSE.md
- 商用条件: https://mailwoman.post/license/terms/commercial-2027-01

サードパーティ学習データの帰属表示および ODbL 上の義務は、どちらのライセンス形態においても各々のライセンスに引き続き準拠します。

## 引用

```bibtex
@software{mailwoman2026,
  title = {Mailwoman: Neural Address Parser},
  author = {Ellis, Teffen and contributors},
  year = {2026},
  version = {12.6.0},
  url = {https://github.com/sister-software/mailwoman},
  license = {AGPL-3.0-only OR LicenseRef-Commercial}
}
```
