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
