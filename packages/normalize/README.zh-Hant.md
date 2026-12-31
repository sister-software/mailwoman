<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-active.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/normalize

針對郵政地址的確定性文字正規化工具。清理 Unicode 形式、標點符號、CJK 字元、逗號間距與空白字元，同時維護精確對應回原始字串的 `offsetMap`。

## 安裝

```sh
npm install @mailwoman/normalize
```

## 快速開始

```ts
import { normalize } from "@mailwoman/normalize"

const result = normalize("123  Main   St.,Mountain View")
console.log(result.normalized) // "123 Main St., Mountain View"
console.log(result.offsetMap[4]) // 5 (character index in raw input)
```

每項轉換都會更新 `offsetMap`，讓下游斷詞器與解析器始終回報呼叫端原始文字中的精確區間。

## 轉換步驟

`normalize(raw, opts?)` 依序組合以下純函式、確定性處理階段：

| 階段                                  | 預設狀態 | 作用                                                    |
| ------------------------------------- | -------- | ------------------------------------------------------- |
| Unicode NFC（`applyNFC`）             | 開啟     | 標準 Unicode 合成（設定 `skipNFC: true` 可停用）        |
| CJK 正規化（`applyCjkNormalization`） | 開啟     | 摺疊全形 ASCII 與表意空格，並處理日本郵政符號 `〒`      |
| 標點符號（`applyPunctuation`）        | 開啟     | 正規化彎引號與破折號，同時保留撇號                      |
| 逗號間距                              | 開啟     | 在緊鄰文字的逗號後插入空格                              |
| 空白字元（`collapseWhitespace`）      | 開啟     | 合併重複空格、定位字元與不斷行空格，並修剪首尾空白      |
| 縮寫展開（`expandAbbreviations`）     | 選用     | 當 `expandAbbreviations: true` 時展開標準街道與方位縮寫 |
| 大小寫摺疊                            | 選用     | 當 `caseFold: true` 時套用支援地區設定的小寫轉換        |

您也可以直接從 `@mailwoman/normalize` 匯入個別轉換（`applyNFC`、`applyCjkNormalization`、`applyPunctuation`、`collapseWhitespace`、`expandAbbreviations`）與位移對應工具（`composeMaps`、`identityMap`）。

## 相關套件

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — 結構化查詢形態與郵遞區號分析
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — 分階段執行時期管線協調器
- [Mailwoman 文件](https://mailwoman.post)

## 授權

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可免除 AGPL 原始碼公開義務——詳見 [mailwoman.post/license](https://mailwoman.post/license)。
