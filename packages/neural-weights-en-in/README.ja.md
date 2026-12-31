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

# @mailwoman/neural-weights-en-in

[Mailwoman](https://mailwoman.post) 向けのインド英語（`en-IN`）データ専用ウェイトオーバーレイです。`mailwoman.baseWeights` を通じて `@mailwoman/neural-weights-en-us` の `model.onnx` と `tokenizer.model` を共有しつつ、エリアから都市への地名タイプペア（`Bangalore` や `Bengaluru` のような歴史的・改称後の英語都市名を含む）によってインド住所の解析を有効にします。

## インストール

```sh
npm install mailwoman @mailwoman/neural-weights-en-us @mailwoman/neural-weights-en-in
```

## 使い方

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "en-IN" })
const { tree } = await parser.parse("12 MG Road, Indiranagar, Bengaluru, Karnataka 560038")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "12 MG Road, Indiranagar, Bengaluru, Karnataka 560038" --locale en-IN
```

## パッケージの内容

- **インド地名タイプペアインデックス:** Who's On First の現行エリア・都市ペアおよび英語の都市改称バリエーションを収録し、下位地域を親都市から分離して解決する `pair-index-in.bin`。
- **街路形態素:** 街路種別解析用の `fst-street-morphology.bin`。
- **共有エビデンス辞書:** `anchor-lexicon-v1.json`、`country-surface-lexicon-v1.json`、`locality-surface-lexicon-v7.json`、`street-type-lexicon-v4.json`。
- **メタデータと出所情報:** `model-card.json`、`PROVENANCE.json`、`LICENSE.md`。

## 帰属表示

このウェイトオーバーレイは `@mailwoman/neural-weights-en-us` モデルグラフを通じてデコードされます。そのグラフは OpenStreetMap 由来の住所行で学習されています：

> © OpenStreetMap contributors. Data licensed under the Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); see https://www.openstreetmap.org/copyright.

インド地名タイプペアインデックス（`pair-index-in.bin`）は Who's On First の地名データ (https://whosonfirst.org/docs/licenses/) を使用しています。完全なデータソース帰属表示はこのパッケージ内の `LICENSE.md` と `PROVENANCE.json` に記載されており、Mailwoman の ODbL 準拠声明については https://mailwoman.post/resources/osm/attribution で説明しています。

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスで提供されます。商用ライセンスでは AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) を参照してください。
