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

# @mailwoman/core

[Mailwoman](https://mailwoman.post) 地址解析器的執行階段核心。它提供分階段管線協調器、BIO 轉樹狀結構解碼器、序列化器、分詞原語與資料根目錄路徑解析功能。

大多數應用程式可直接安裝頂層套件 [`mailwoman`](https://www.npmjs.com/package/mailwoman)。當你需要組裝自訂解析管線，或圍繞解碼後的 `AddressTree` 值建立工具時，請使用 `@mailwoman/core`。

## 安裝

```sh
npm install @mailwoman/core
```

## 快速開始

將標記後的 BIO 詞元解碼為結構化的 `AddressTree` 並序列化為 JSON：

```ts
import { buildAddressTree, decodeAsJSON } from "@mailwoman/core/decoder"

const tree = buildAddressTree("1600 Amphitheatre Pkwy, Mountain View, CA 94043", [
	{ piece: "1600", label: "B-house_number", start: 0, end: 4, confidence: 0.99 },
	{ piece: "Amphitheatre", label: "B-street", start: 5, end: 17, confidence: 0.98 },
	{ piece: "Pkwy", label: "I-street", start: 18, end: 22, confidence: 0.97 },
	{ piece: "Mountain", label: "B-locality", start: 24, end: 32, confidence: 0.99 },
	{ piece: "View", label: "I-locality", start: 33, end: 37, confidence: 0.99 },
	{ piece: "CA", label: "B-region", start: 39, end: 41, confidence: 0.99 },
	{ piece: "94043", label: "B-postcode", start: 42, end: 47, confidence: 0.99 },
])

console.log(decodeAsJSON(tree))
```

使用 `runPipeline` 組合自訂的執行階段：

```ts
import { runPipeline } from "@mailwoman/core/pipeline"
import { normalize } from "@mailwoman/normalize"

const result = await runPipeline("1600 Amphitheatre Pkwy, Mountain View, CA 94043", {
	normalize,
})

console.log(result.normalized.normalized, result.timing)
```

## 子路徑匯出

| 子路徑                         | 用途                                                                                                      |
| ------------------------------ | --------------------------------------------------------------------------------------------------------- |
| `@mailwoman/core/pipeline`     | `runPipeline`、階段執行器、`RequestContext`、故障追蹤與管線型別                                           |
| `@mailwoman/core/decoder`      | `buildAddressTree`、`decodeAsJSON`、`decodeAsTuples`、`decodeAsXML`、`createCalibrator` 與 `validateTree` |
| `@mailwoman/core/tokenization` | `Span`、`Graph`、`TextFragment` 與片段正規化輔助函式                                                      |
| `@mailwoman/core/resolver`     | `ResolverBackend`、`ResolveOpts`、`ResolvedPlace` 與地點 ID 編解碼器                                      |
| `@mailwoman/core/data-root`    | 依環境建立資料、快取與暫存根目錄路徑的建構器                                                              |
| `@mailwoman/core/layers`       | 空間圖層清單結構描述與來源輔助函式                                                                        |
| `@mailwoman/core/types`        | `Classification`、`ClassificationsMatchMap` 與共用對應型別                                                |

## 資料根目錄

`@mailwoman/core/data-root` 將資料劃分為四個根目錄，讓建置、快取與快照保持隔離：

| 類型     | 環境變數               | 角色                                     |
| -------- | ---------------------- | ---------------------------------------- |
| 暫存目錄 | `MAILWOMAN_TEMP_ROOT`  | 暫時性建置暫存檔案                       |
| 目前來源 | `MAILWOMAN_CACHE_ROOT` | 可重新擷取的上游來源與下載快取           |
| 快照來源 | `MAILWOMAN_DATA_ROOT`  | 位於 `snapshots/` 下的含日期唯讀上游快照 |
| 建置成品 | `MAILWOMAN_DATA_ROOT`  | 可重現的地名辭典、地址與語料成品         |

## 相關套件

- [`mailwoman`](https://www.npmjs.com/package/mailwoman) — 完整的 CLI 與高階解析器 API
- [`@mailwoman/normalize`](https://www.npmjs.com/package/@mailwoman/normalize) — 確定性輸入正規化
- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural) — 適用於 Node、瀏覽器與 Workers 的神經分類器執行階段
- [Mailwoman 文件](https://mailwoman.post)

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可豁免 AGPL 原始碼公開義務 — 詳見 [mailwoman.post/license](https://mailwoman.post/license)。
