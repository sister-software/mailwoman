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
