<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-1d40bc?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/locale-hint

快速、無需詞典的地址查詢地區設定偵測。無須載入地名詞典，即可依據文字組成、郵遞區號格式與呼叫端偏好推導出排序後的 `LocaleHint`。

## 安裝

```sh
npm install @mailwoman/locale-hint @mailwoman/postcode
```

## 快速開始

```ts
import { detectLocale } from "@mailwoman/locale-hint"
import { computeQueryShape } from "@mailwoman/postcode/recognizer/query-shape"

const shape = computeQueryShape("10 Downing Street, London SW1A 2AA")
const hint = detectLocale(shape)

console.log(hint.locale) // "en-GB"
console.log(hint.confidence, hint.source)
console.log(hint.alternatives)
```

## 優先順序運作方式

`detectLocale(shape, opts?)` 同步執行並回傳包含所選 `locale`、`confidence`、已排序 `alternatives`、偵測到的 `script` 占比與 `source` 的 `LocaleHint`：

1. **呼叫端明確提示（`opts.hint`）：** 一律優先，回傳 `source: "caller"` 且信心度為 `1`，同時仍會依據輸入結構填入 `alternatives`。
2. **環境地區設定（`opts.environmentLocale`）：** 未傳入明確提示時優先，回傳 `source: "environment"`。
3. **結構化偵測：** 對非拉丁文字（`scoreByScript`）與具辨識度的郵遞區號形態（`scoreByPostcode`）評分。
4. **機器備援（`opts.machinePreferences`）：** 僅在未符合任何文字或郵遞區號證據時套用。

## 匯出

- `detectLocale(shape, opts?)` — 回傳 `LocaleHint` 的主要同步偵測器
- `scoreByScript(shape)` — 基於文字的地區候選評分器
- `scoreByPostcode(shape)` — 基於郵遞區號格式的地區候選評分器
- `scoreFallback(shape)` — 預設備援候選評分器

## 相關套件

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — `computeQueryShape` 產生 `QueryShape` 輸入
- [`@mailwoman/kind-classifier`](https://www.npmjs.com/package/@mailwoman/kind-classifier) — 依據正規化輸入與 `QueryShape` 分類查詢類型
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — `LocaleHint` 型別與管線協調器
- [Mailwoman 文件](https://mailwoman.post)

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可免除 AGPL 原始碼公開義務——請參閱 [mailwoman.post/license](https://mailwoman.post/license)。
