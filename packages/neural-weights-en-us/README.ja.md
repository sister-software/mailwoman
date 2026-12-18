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

# @mailwoman/neural-weights-en-us

[Mailwoman](https://mailwoman.post) 向けニューラル住所パーサーのベース重みパッケージです。このデータ専用パッケージには、共有マルチロケール ONNX モデル、SentencePiece トークナイザー、米国の郵便番号・地名種別ペア用アーティファクト、および米国英語（`en-US`）とラテン文字ロケール向けの根拠レキシコンが含まれています。`@mailwoman/neural` が実行時に自動で読み込みます。

## インストール

`mailwoman` はデフォルトで `@mailwoman/neural-weights-en-us` をインストールします。プロジェクトに Mailwoman を追加する際は、両方を直接インストールしてください：

```sh
npm install mailwoman @mailwoman/neural-weights-en-us
```

## 使い方

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "en-US" })
const { tree } = await parser.parse("1600 Amphitheatre Parkway, Mountain View, CA 94043")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "1600 Amphitheatre Parkway, Mountain View, CA 94043" --locale en-US
```

## このパッケージに含まれるもの

- **ベースモデルとトークナイザー:** `model.onnx`（量子化済み ONNX シーケンスラベラー）および `tokenizer.model`（SentencePiece unigram 語彙）。すべてのラテン文字ロケールの重みオーバーレイで共有されます。
- **推論遷移とキャリブレーション:** `crf-transitions.json`、`semi-crf-transitions.json`、`grammar-families.json`、`calibration.json`、および `calibration-per-locale.json`。
- **米国向け検索・オートコンプリートアーティファクト:** `postcode-us.bin`、`postcode-prefix-us.bin`、`pair-index-us.bin`、`fst-en-us.bin`、および `fst-street-morphology.bin`。
- **共有根拠レキシコン:** `anchor-lexicon-v1.json`、`country-surface-lexicon-v1.json`、`locality-surface-lexicon-v7.json`、および `street-type-lexicon-v4.json`。
- **メタデータと来歴情報:** `model-card.json`、`PROVENANCE.json`、および `LICENSE.md`。

## 帰属表示

このモデルは、OpenStreetMap に由来する住所データ行と、公的機関の公開データおよびオープンなガゼティア（地名辞書）データソースを用いて学習されています：

> © OpenStreetMap contributors. Data licensed under the Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); see https://www.openstreetmap.org/copyright.

`LICENSE.md` には学習器に投入されたすべてのデータソースと必要な帰属表示が記載されており、`PROVENANCE.json` には実際の学習ソースとその行数が記録されています。OpenStreetMap の学習用抽出データは ODbL 1.0 のもと https://huggingface.co/datasets/sister-software/mailwoman-osm-training-extract で別途公開されています。Mailwoman の ODbL 準拠に関する声明は https://mailwoman.post/resources/osm/attribution をご覧ください。

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスにより AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) を参照してください。
