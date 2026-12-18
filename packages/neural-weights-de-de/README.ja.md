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

# @mailwoman/neural-weights-de-de

[Mailwoman](https://mailwoman.post) 向けのドイツ語（`de-DE`）データ専用重みオーバーレイパッケージです。`mailwoman.baseWeights` を介して `@mailwoman/neural-weights-en-us` の `model.onnx` と `tokenizer.model` を共有しつつ、ドイツ郵便番号アンカー、`Ortsteil` と `Gemeinde` の地名種別ペア、およびオートコンプリートデータによってドイツ住所の解析を有効にします。

## インストール

```sh
npm install mailwoman @mailwoman/neural-weights-en-us @mailwoman/neural-weights-de-de
```

## 使い方

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "de-DE" })
const { tree } = await parser.parse("Neusser Str. 12, Nippes, 50733 Köln")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "Neusser Str. 12, Nippes, 50733 Köln" --locale de-DE
```

## パッケージに含まれる内容

- **ドイツ郵便番号アンカー:** 5桁のドイツ郵便番号に対応する `postcode-de.bin`。
- **ドイツ地名種別ペアインデックス:** 従属地域の曖昧性解消のために Who's On First の `Ortsteil` と `Gemeinde` のペアを提供する `pair-index-de.bin`。
- **オートコンプリートと街路形態素解析:** `fst-de-de.bin` および `fst-street-morphology.bin`。
- **共有エビデンス辞書:** `anchor-lexicon-v1.json`、`country-surface-lexicon-v1.json`、`locality-surface-lexicon-v7.json`、`street-type-lexicon-v4.json`。
- **メタデータと来歴情報:** `model-card.json`、`PROVENANCE.json`、`LICENSE.md`。

## 出典・帰属表示

この重みオーバーレイは `@mailwoman/neural-weights-en-us` のモデルグラフを通じてデコードされます。そのグラフは OpenStreetMap に由来する住所レコードで学習されています。

> © OpenStreetMap contributors. データは Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/) に基づきライセンスされています。詳細は https://www.openstreetmap.org/copyright を参照してください。

ドイツ地名種別ペアインデックス（`pair-index-de.bin`）は Who's On First (https://whosonfirst.org/docs/licenses/) の地名データを使用しています。本パッケージ内の `LICENSE.md` および `PROVENANCE.json` に全出典の帰属表示が記載されており、https://mailwoman.post/resources/osm/attribution で Mailwoman の ODbL 準拠声明を説明しています。

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスでは AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) をご覧ください。
