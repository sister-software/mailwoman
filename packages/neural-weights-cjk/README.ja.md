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

# @mailwoman/neural-weights-cjk

日本語、韓国語、繁体字中国語（台湾）、簡体字中国語の文字体系を単一モデルで扱う、[Mailwoman](https://mailwoman.post) 向けの文字レベルニューラル住所パーサー用ベース重みパッケージです。このデータ専用パッケージは SentencePiece トークナイザーを使わず Unicode 文字語彙を直接マッピングし、`@mailwoman/neural-weights-ja-jp` および `@mailwoman/neural-weights-zh-cn` のベース重みパッケージとして機能します。

## インストール

デフォルトのグローバルな byte-stem モデル `@mailwoman/neural-weights-en-us` は、`onnxruntime-node` なしで組み込み Rust ランタイム上にて CJK 文字体系をすでにネイティブ処理します。このレガシーな文字レベル重みパッケージとオプションのピア依存関係 `onnxruntime-node` は、独立した CJK 文字グラフを明示的に使用する場合にのみインストールしてください。

```sh
npm install mailwoman @mailwoman/neural-weights-cjk onnxruntime-node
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

## パッケージに含まれる内容

- **文字レベル ONNX モデル:** `model.onnx`。外部チャネル入力なしで日本語・韓国語・中国語の解析に共通使用されます。
- **文字語彙:** `char-vocab.json`。SentencePiece トークナイザーを使用せず Unicode コードポイントを直接マッピングします。
- **メタデータと来歴情報:** `model-card.json`、`PROVENANCE.json`、`LICENSE.md`。

## 出典・帰属表示

このモデルの学習データには、公開されている住所および行政区分レジストリが含まれています。

- **日本:** 住所データ © Overture Maps Foundation contributors (https://docs.overturemaps.org/attribution/)、Who's On First (https://whosonfirst.org/docs/licenses/) の行政地名、および National Tax Agency Corporate Number Publication Site（国税庁 法人番号公表サイト）の法人番号データ。
- **韓国:** Ministry of the Interior and Safety（행정안전부）による道路名住所データ（도로명주소, 주소DB）および地方行政許認可データ（지방행정인허가데이터）。Korea Open Government License Type 1（공공누리 제1유형）に基づき提供されています。
- **台湾:** OpenAddresses 経由の住所データ © Overture Maps Foundation contributors。Open Government Data License, Taiwan, v1.0（政府資料開放授權條款－第1版）に基づく提供元：New Taipei City Government Civil Affairs Bureau、Taichung City Government Civil Affairs Bureau、Kaohsiung City Government Civil Affairs Bureau、Taipei City Government Civil Affairs Bureau、Taoyuan City Government Civil Affairs Bureau、Tainan City Government Civil Affairs Bureau、Changhua County Government Civil Affairs Office、Pingtung County Government、Yunlin County Government、Hsinchu County Civil Affairs Office、Miaoli Civil Affairs Office、Hsinchu City Civil Affairs Office、Keelung City Government Civil Affairs Bureau、Penghu County Government、Kinmen County Civil Affairs Office。企業登記データは Ministry of Economic Affairs, Administration for Commerce Development（經濟部商業發展署）によるものです。

出典の詳細については、本パッケージ内の `LICENSE.md` および `PROVENANCE.json` を参照してください。

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスでは AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) をご覧ください。
