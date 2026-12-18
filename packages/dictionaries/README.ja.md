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

# @mailwoman/dictionaries

アップストリームからのダウンロードを管理することなく、同梱された多言語の住所辞書および国別の郵便メタデータに Node からアクセスできます。辞書ファイルのパスを直接解決したり、1 回の関数呼び出しで言語別のストップワードを読み込んだりできます。

## インストール

```sh
npm install @mailwoman/dictionaries
```

## クイックスタート

```ts
import { readLibPostalSingleWordStopwords, resourceDictionaryPath, sslAddressSpecsPath } from "@mailwoman/dictionaries"

const stopwords = await readLibPostalSingleWordStopwords("fr")
// Set { "la", "le", "des", … }

const streetTypesFile = resourceDictionaryPath("libpostal", "en", "street_types.txt")
const countryMetadataDir = sslAddressSpecsPath().toString()
```

## 同梱データ

- **libpostal 辞書** — `libpostal` 配下にある言語別の通り種別、方向語、部屋・区画用語、およびストップワード。
- **Google libaddressinput メタデータ** — `sslAddressSpecsPath()` で取得できる国別の住所形式および郵便番号仕様。
- **厳選された参照テーブル** — `internal` 配下の補助的な郵便・地名テーブル。

すべてのパスヘルパーはパッケージマニフェスト経由で解決されるため、ローカルチェックアウトとインストール済みの `node_modules` の両方で同一に動作します。

## データの帰属表示

- [libpostal](https://github.com/openvenues/libpostal) 辞書 — MIT (© 2015 openvenues)。
- Google [libaddressinput](https://github.com/google/libaddressinput) 住所メタデータ — Apache-2.0。
- [Who's On First](https://whosonfirst.org/) 由来の参照テーブル — [whosonfirst.org/docs/licenses](https://www.whosonfirst.org/docs/licenses/) を参照してください。

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスでは AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) をご覧ください。
