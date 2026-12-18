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
