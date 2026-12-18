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

# @mailwoman/neural-weights-es-es

[Mailwoman](https://mailwoman.post) 向けのスペイン語（`es-ES`）データ専用重みオーバーレイです。`mailwoman.baseWeights` を介して `@mailwoman/neural-weights-en-us` の `model.onnx` と `tokenizer.model` を共有しつつ、スペインの郵便番号アンカー、地名種別ペア、オートコンプリートデータによってスペインの住所解析を有効にします。

## インストール

```sh
npm install mailwoman @mailwoman/neural-weights-en-us @mailwoman/neural-weights-es-es
```

## 使い方

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "es-ES" })
const { tree } = await parser.parse("Calle de Alcalá 42, 28014 Madrid")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "Calle de Alcalá 42, 28014 Madrid" --locale es-ES
```

## このパッケージに含まれるもの

- **スペイン郵便番号アンカー:** 5 桁のスペイン郵便番号向けの `postcode-es.bin`。
- **スペイン地名種別ペアインデックス:** 従属地域の曖昧さ解消を行う `pair-index-es.bin`。
- **オートコンプリートと街路形態素:** `fst-es-es.bin` および `fst-street-morphology.bin`。
- **共有根拠レキシコン:** `anchor-lexicon-v1.json`、`country-surface-lexicon-v1.json`、`locality-surface-lexicon-v7.json`、および `street-type-lexicon-v4.json`。
- **メタデータと来歴情報:** `model-card.json`、`PROVENANCE.json`、および `LICENSE.md`。

## 帰属表示

この重みオーバーレイは、`@mailwoman/neural-weights-en-us` のモデルグラフを通じてデコードを行います。そのグラフは OpenStreetMap に由来する住所データ行で学習されています：

> © OpenStreetMap contributors. Data licensed under the Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); see https://www.openstreetmap.org/copyright.

このパッケージ内の `LICENSE.md` と `PROVENANCE.json` にはベースモデルで必要な帰属表示が再掲されており、Mailwoman の ODbL 準拠に関する声明は https://mailwoman.post/resources/osm/attribution で説明されています。

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスにより AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) を参照してください。
