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

# @mailwoman/neural-weights-en-gb

[Mailwoman](https://mailwoman.post) 向けのイギリス英語（`en-GB`）データ専用ウェイトオーバーレイです。`mailwoman.baseWeights` を通じて `@mailwoman/neural-weights-en-us` の `model.onnx` と `tokenizer.model` を共有しつつ、英国郵便番号アンカー、従属地域の地名タイプペア、オートコンプリートデータによって英国住所の解析を有効にします。

## インストール

```sh
npm install mailwoman @mailwoman/neural-weights-en-us @mailwoman/neural-weights-en-gb
```

## 使い方

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "en-GB" })
const { tree } = await parser.parse("10 Downing Street, Westminster, London SW1A 2AA")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "10 Downing Street, Westminster, London SW1A 2AA" --locale en-GB
```

## パッケージの内容

- **英国郵便番号アンカー:** ユニット郵便番号および outward ディストリクト用の `postcode-gb.bin` と `postcode-prefix-gb-esw.bin`。
- **英国地名タイプペアインデックス:** 近隣地域・ward・borough の子から親へのペアを提供する `pair-index-gb.bin`（例: `Manchester` 内の `Didsbury`）。
- **オートコンプリートおよび街路形態素:** `fst-en-gb.bin` と `fst-street-morphology.bin`。
- **共有エビデンス辞書:** `anchor-lexicon-v1.json`、`country-surface-lexicon-v1.json`、`locality-surface-lexicon-v7.json`、`street-type-lexicon-v4.json`。
- **メタデータと出所情報:** `model-card.json`、`PROVENANCE.json`、`LICENSE.md`。

## 帰属表示

このウェイトオーバーレイは `@mailwoman/neural-weights-en-us` モデルグラフを通じてデコードされます。そのグラフは OpenStreetMap 由来の住所行で学習されています：

> © OpenStreetMap contributors. Data licensed under the Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); see https://www.openstreetmap.org/copyright.

英国地名タイプペアインデックス（`pair-index-gb.bin`）には、Who's On First の地名ペアと Office for National Statistics Postcode Directory のロンドン ward 名が含まれています：

> Data from Who's On First. License: https://whosonfirst.org/docs/licenses/. Contains Ordnance Survey data © Crown copyright and database right.
>
> Contains OS data © Crown copyright and database right 2026. Contains Royal Mail data © Royal Mail copyright and database right 2026. Source: Office for National Statistics licensed under the Open Government Licence v.3.0.

完全なデータソース帰属表示はこのパッケージ内の `LICENSE.md` と `PROVENANCE.json` に記載されており、Mailwoman の ODbL 準拠声明については https://mailwoman.post/resources/osm/attribution で説明しています。

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスで提供されます。商用ライセンスでは AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) を参照してください。
