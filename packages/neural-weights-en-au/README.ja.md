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

# @mailwoman/neural-weights-en-au

[Mailwoman](https://mailwoman.post) 向けのオーストラリア英語（`en-AU`）データ専用重みオーバーレイパッケージです。`mailwoman.baseWeights` を介して `@mailwoman/neural-weights-en-us` の `model.onnx` と `tokenizer.model` を共有しつつ、オーストラリア向けロケールルーティングと国別スコープでの曖昧性解消（例：`WA` を Washington ではなく Western Australia として解決）を有効にします。

## インストール

```sh
npm install mailwoman @mailwoman/neural-weights-en-us @mailwoman/neural-weights-en-au
```

## 使い方

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "en-AU" })
const { tree } = await parser.parse("42 St Georges Terrace, Perth WA 6000")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "42 St Georges Terrace, Perth WA 6000" --locale en-AU
```

## パッケージに含まれる内容

- **共有エビデンス辞書:** ベースモデルが期待するチャネルに一致する `anchor-lexicon-v1.json`、`country-surface-lexicon-v1.json`、`locality-surface-lexicon-v7.json`、`street-type-lexicon-v4.json`。
- **街路形態素解析:** 街路種別解析用の `fst-street-morphology.bin`。
- **メタデータと来歴情報:** `model-card.json`、`PROVENANCE.json`、`LICENSE.md`。

## 出典・帰属表示

この重みオーバーレイは `@mailwoman/neural-weights-en-us` のモデルグラフを通じてデコードされます。そのグラフは OpenStreetMap に由来する住所レコードで学習されています。

> © OpenStreetMap contributors. データは Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/) に基づきライセンスされています。詳細は https://www.openstreetmap.org/copyright を参照してください。

本パッケージ内の `LICENSE.md` および `PROVENANCE.json` にはベースモデルに必要な帰属表示が再掲されており、https://mailwoman.post/resources/osm/attribution で Mailwoman の ODbL 準拠声明を説明しています。

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスでは AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) をご覧ください。
