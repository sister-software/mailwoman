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

# @mailwoman/dossier

依據物業紀錄、空間圖層讀數與服務商可用性申報，彙整可稽核、按時間點切分的建築檔案。每項結論均引用其背後的來源紀錄，每處缺口則呈現為明確的未決問題，並搭配釐清該問題所需的紀錄。

## 安裝

```sh
npm install @mailwoman/dossier
```

需要 Node.js `^24.22.3 || >=26.13.1`。

## 快速開始

```ts
import { buildDossier, renderReport, reportLines, validateRecords, type DossierRecords } from "@mailwoman/dossier"

const records: DossierRecords = {
	sources: [
		{
			id: "permit-2025",
			publisher: "City Buildings Department",
			title: "Building permit",
			url: null,
			observedAt: "2025-05-10",
			availableAt: "2025-05-12",
			retrievedAt: "2026-01-15",
		},
	],
	entities: [
		{
			id: "building:harbor-house",
			kind: "building",
			label: "Harbor House",
			externalIDs: [],
		},
	],
	aliases: [],
	containment: [],
	claims: [],
	counts: [],
	events: [],
	relations: [],
	windows: [],
	availability: [],
	readings: [],
	filings: [],
}

const issues = validateRecords(records)
const dossier = buildDossier(records, { asOf: "2025-06-30" })
const lines = reportLines(dossier)
const markdown = renderReport(dossier)
```

## 核心能力

- **嚴格的 `asOf` 准入：** 嚴格依來源的 `availableAt` 日期准入紀錄，確保歷史檔案絕不洩漏截止日之後發布的資訊。
- **前置驗證（`validateRecords`）：** 在建置檔案前攔截懸空的實體、來源或主張參照、重複 ID、格式錯誤的 ISO 日期與超出範圍的座標，並將缺少可用日期或未載明來源的情形以警告回報。
- **具來源的主張與推導：** 跨八個獨立維度追蹤觀測、推導與推論主張，僅於每項前置主張皆已准入時才准入推導主張。
- **配置與圖層讀數：** 透過明確的建築主體或已准入的範圍歸屬（`census-block:<GEOID>`、H3 網格或郵遞區號）附加空間圖層讀數，並將未比對到的讀數列於 `unplaced`。
- **可服務性例外分析（`explainCheck`）：** 區分經調查的缺席與 `source_present` 未知狀態，並建立包含支持、衝突與缺失證據的結構化假設（`identity`、`access`、`capacity`、`installation`、`route`）。
- **附引用的報告（`reportLines`、`renderReport`）：** 輸出具型別的行紀錄（`conclusion`、`absence`、`question`、`guidance`、`derivation`、`source`）與相符的 Markdown，每項結論皆引用其獲准入的來源。

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可免除 AGPL 原始碼公開義務——請參閱 [mailwoman.post/license](https://mailwoman.post/license)。
