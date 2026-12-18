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

# @mailwoman/postcode

国際郵便番号の構文検証、スパン検出、部分補完チェック、およびゼロコピーのバイナリ郵便番号リーダーを提供します。すべての処理は文字列または `Uint8Array` バッファ上でメモリ内動作し、ファイルシステムに依存しません。

## インストール

```sh
npm install @mailwoman/postcode
```

## クイックスタート

```ts
import { acceptPostcode, countriesFromPostcodeFormat, subregionsForPostcode } from "@mailwoman/postcode"

acceptPostcode("SW1A 1AA", "GB") // true
countriesFromPostcodeFormat("110 00") // ["CZ", "SK", "SE", "GR"]
subregionsForPostcode("35203", "US") // [{ key: "AL", isoid: "AL" }]
```

部分的な郵便番号プレフィックスが有効なコードへ補完可能かどうかを確認したり、住所行全体から郵便番号スパンを検出したりできます。

```ts
import { canComplete } from "@mailwoman/postcode"
import { findPostcodeSpans } from "@mailwoman/postcode/postal-spans"

canComplete("SW1A", { countries: ["GB"] })
findPostcodeSpans("10 Downing Street, London SW1A 2AA")
```

## 構文・所属確認・地理情報

`@mailwoman/postcode` は、性質の異なる 3 つの問いを明確に分離しています。

- **構文（`acceptPostcode`, `hasPostcodeForm`, `countriesFromPostcodeFormat`, `canComplete`）：** 完全または部分的な値が国の郵便番号文法に一致するかを検証します（ハイフンなしの米国 ZIP+4 などの一般的な表記ゆれを含む）。5 桁の数字など複数国で共通する形式では、一致するすべての国を返します。
- **所属確認（`PostcodeBinaryLookup`, `RangePostcodeBinaryLookup`, `PostcodePrefixIndexLookup`）：** `Uint8Array` または HTTP バイトレンジからコンパクトな `PCB1` 完全一致バイナリおよび `PFX1` プレフィックスインデックスを読み取り、JavaScript のハッシュテーブルをロードせずに割り当て済みコードを検証します。
- **地理情報（`subregionsForPostcode`, `candidateSystemsForPostcode`, `isUnitGradePostcodeHit`, `areaPostcodeLeadsLocality`）：** プレフィックスをサブリージョンに対応付け、実測に基づく郵便番号の粒度ティア（ユニット粒度とエリア粒度）を提供します。

## サブパスエクスポート

| サブパス                                     | 主なエクスポート                                                                                                                                                                                                             |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@mailwoman/postcode`                        | `acceptPostcode`, `hasPostcodeForm`, `canComplete`, `countriesFromPostcodeFormat`, `subregionsForPostcode`, `normalizePostcodeDisplay`, `candidateSystemsForPostcode`, `isUnitGradePostcodeHit`, `areaPostcodeLeadsLocality` |
| `@mailwoman/postcode/postal-spans`           | `findPostcodeSpans`                                                                                                                                                                                                          |
| `@mailwoman/postcode/recognizer/postal`      | `postal` 文法ファミリー、`postalCandidates`, `acceptingCountries`, `splitPrintedPostcode`                                                                                                                                    |
| `@mailwoman/postcode/recognizer/query-shape` | `computeQueryShape`（`structure` と `postal` の認識器を合成）                                                                                                                                                                |
| `@mailwoman/postcode/binary-resolver`        | `PostcodeBinaryLookup`, `serializePostcodeBinary`、GB セクター集約機能                                                                                                                                                       |
| `@mailwoman/postcode/range-binary-resolver`  | `RangePostcodeBinaryLookup`, `httpPostcodeRangeReader`                                                                                                                                                                       |
| `@mailwoman/postcode/prefix`                 | `PostcodePrefixIndexLookup`, `serializePostcodePrefixIndex`                                                                                                                                                                  |

## 関連パッケージ

- [`@mailwoman/recognizer`](https://www.npmjs.com/package/@mailwoman/recognizer) — `postal` および `computeQueryShape` を支える WebAssembly 文法エンジン
- [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) — 国別の住所フォーマットおよび郵便テーブル
- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — 郵便番号の整合性を適用する住所ツリーリゾルバー
- [Mailwoman ドキュメント](https://mailwoman.post)

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスでは AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) を参照してください。
