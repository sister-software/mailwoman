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

# @mailwoman/registry

ネットワーク呼び出しなしで、ブランド付き TypeScript 型を用いて標準化された地理・言語識別子の検証、解析、相互参照を行います。ISO 3166-1 国コード、IATA 空港コード、BCP 47 言語タグ、ISO 639 言語、ISO 15924 文字体系、日付範囲付きの国グループ、SIMD 高速化 WebAssembly バッチ分類器をカバーしています。

## インストール

```sh
npm install @mailwoman/registry
```

## クイックスタート

```ts
import {
	alpha2ForAlpha3,
	groupingMembers,
	interpretCountryOrAirportCode,
	isCountryCodeAlpha2,
	parseLanguageTag,
	unicodeScriptsOf,
} from "@mailwoman/registry"

isCountryCodeAlpha2("GB") // true (narrows to ISO.CountryCode_3166_1_Alpha2)
alpha2ForAlpha3("AUS") // "AU"
interpretCountryOrAirportCode("AUS") // both Australia (ISO 3166-1) and Austin-Bergstrom Airport (IATA)
parseLanguageTag("JA-JPAN-JP") // canonical RFC 5646 tag: "ja-Jpan-JP"
unicodeScriptsOf("Jpan") // ["Hani", "Hira", "Kana"]
groupingMembers("eu", { at: "2026-12-10" }) // active EU member states on that date
```

## サブパスとバンドルサイズ

使用するルックアップ成果物だけをバンドラーが保持できるよう、限定されたサブパスからインポートしてください：

| サブパス                                      | 提供内容                                                                                          |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `@mailwoman/registry/iso3166/alpha2`          | `isCountryCodeAlpha2`, `parseCountryCodeAlpha2`（85 バイトのビットセット）                        |
| `@mailwoman/registry/iso3166/alpha3`          | `isCountryCodeAlpha3`, `parseCountryCodeAlpha3`                                                   |
| `@mailwoman/registry/iso3166/records`         | `getCountryByAlpha2`, `getCountryByAlpha3`, `getCountryByNumeric`（かつて使用されたコードを含む） |
| `@mailwoman/registry/iso3166/relations`       | `alpha2ForAlpha3`, `alpha3ForAlpha2`, `alpha2ForNumeric`                                          |
| `@mailwoman/registry/iata/airports/validate`  | `isAirportCode`, `parseAirportCode`                                                               |
| `@mailwoman/registry/iata/airports/records`   | `getAirportByIATA`, `airportsInCountry`                                                           |
| `@mailwoman/registry/overlap/country-airport` | `isCountryAirportCollision`, `interpretCountryOrAirportCode`                                      |
| `@mailwoman/registry/bcp47/tag`               | `parseLanguageTag`, `isLanguageTag`, `impliedScript`                                              |
| `@mailwoman/registry/iso639/languages`        | `parseLanguageSubtag`, `getLanguage`（抑制文字体系、マクロ言語、スコープ）                        |
| `@mailwoman/registry/iso15924/codes`          | `parseScriptCode`, `getScript`, `unicodeScriptsOf`, `isWrittenInScript`                           |
| `@mailwoman/registry/groupings`               | `getGrouping`, `groupingMembers`, `groupingsOf`, `isGroupingID`（政治的・大陸別グループ）         |
| `@mailwoman/registry/normalize`               | `canonicalSpelling`（監査フラグ付きの明示的な空白除去と大文字化）                                 |

各述語はコンパイル済みスナップショットに対して正規の大文字・小文字および長さを検証し、`string` を対応するブランド型へと絞り込みます。任意の成果物のプロファイルとカバレッジメタデータを取得するには `inspectArtifact()` を使用してください。

## WebAssembly バッチ分類

バンドル済みのスカラー版または SIMD 版 WebAssembly モジュールを使用し、1 回の境界呼び出しでパックされた 3 文字コードの大量バッチを分類します：

```ts
import { readFile } from "node:fs/promises"

import { ClassifyMask, createRegistry, preferredWasmVariant, registryWasmURL } from "@mailwoman/registry/wasm"

const wasm = await readFile(registryWasmURL(preferredWasmVariant()))
const registry = await createRegistry({ wasm })

const packed = new TextEncoder().encode("AUSSFOGBR")
const masks = new Uint8Array(3)
registry.countryAirport.classifyManyInto(packed, masks)
// masks[0] === ClassifyMask.Country | ClassifyMask.Airport | ClassifyMask.Collision
```

## データ出典

固定されたオープンスナップショットからコンパイルしています：[Wikidata](https://www.wikidata.org/) の ISO 3166-1 および大陸所属情報（CC0）、[OurAirports](https://ourairports.com/) の `airports.csv`（パブリックドメイン）、[IANA Language Subtag Registry](https://www.iana.org/assignments/language-subtag-registry/language-subtag-registry)（CC0 1.0）、および[世界銀行](https://www.worldbank.org/ext/en/legal/terms-conditions/datasets)の国別所得グループ分類（CC BY 4.0）。

## ライセンス

`Apache-2.0` ライセンスの下で公開されています — [`LICENSE`](./LICENSE) および [`NOTICE`](./NOTICE) をご覧ください。
