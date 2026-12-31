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
