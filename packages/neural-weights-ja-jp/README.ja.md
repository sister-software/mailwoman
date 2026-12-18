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

# @mailwoman/neural-weights-ja-jp

[Mailwoman](https://mailwoman.post) 向けの日本語（`ja-JP`）データ専用ウェイトオーバーレイです。`mailwoman.baseWeights` 経由で `@mailwoman/neural-weights-cjk` の文字レベル ONNX モデル（`model.onnx`）および文字語彙（`char-vocab.json`、SentencePiece トークナイザーなし）を共有しつつ、日本語オートコンプリートデータを追加します。

## インストール

```sh
npm install mailwoman @mailwoman/neural-weights-cjk @mailwoman/neural-weights-ja-jp
```

## 使い方

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "ja-JP" })
const { tree } = await parser.parse("東京都千代田区丸の内1丁目9-1")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "東京都千代田区丸の内1丁目9-1" --locale ja-JP
```

## このパッケージに含まれるもの

- **日本語オートコンプリートインデックス:** 日本の地名の高速前方一致検索向け `fst-ja-jp.bin`。
- **メタデータと来歴:** `model-card.json`、`PROVENANCE.json`、`LICENSE.md`。

## 帰属表示

このウェイトオーバーレイは `@mailwoman/neural-weights-cjk` 文字レベルモデルグラフを通じてデコードされます。日本語学習データは Overture Maps Foundation contributors (https://docs.overturemaps.org/attribution/)、Who's On First (https://whosonfirst.org/docs/licenses/)、および国税庁 法人番号公表サイト（National Tax Agency Corporate Number Publication Site）に帰属します。完全なソース帰属表示については `LICENSE.md`、`PROVENANCE.json`、および `@mailwoman/neural-weights-cjk` を参照してください。

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスにより AGPL のソースコード公開義務が免除されます。詳細は [mailwoman.post/license](https://mailwoman.post/license) をご覧ください。
