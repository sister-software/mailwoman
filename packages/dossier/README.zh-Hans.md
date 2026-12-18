<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-1d40bc?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/dossier

基于物业记录、空间图层读数与服务商可用性申报，汇总可审计、按时间点切分的建筑档案。每条结论都会引用其背后的来源记录，每处信息缺口都会以显式未决问题的形式呈现，并附带解决该问题所需的记录。

## 安装

```sh
npm install @mailwoman/dossier
```

需要 Node.js `^24.22.3 || >=26.13.1`。

## 快速开始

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

- **严格的 `asOf` 准入：** 严格按来源的 `availableAt` 日期准入记录，确保历史档案绝不泄露截止日期之后发布的信息。
- **前置校验（`validateRecords`）：** 在构建档案前捕获悬空的实体、来源或主张引用、重复 ID、格式错误的 ISO 日期及越界坐标，并将缺失的可用日期或未声明的来源以警告形式呈现。
- **带来源的主张与推导：** 在八个独立维度上追踪观测、推导与推断主张，仅当所有前置主张均获准入时才准入推导主张。
- **归属定位与图层读数：** 通过显式建筑主体或已准入的范围归属（`census-block:<GEOID>`、H3 网格或邮政编码）关联空间图层读数，并将未匹配的读数列于 `unplaced` 下。
- **可服务性异常分析（`explainCheck`）：** 区分已调查的缺失与 `source_present` 未知状态，并构建包含支持、冲突与缺失证据的结构化假设（`identity`、`access`、`capacity`、`installation`、`route`）。
- **带引用的报告（`reportLines`、`renderReport`）：** 输出强类型行记录（`conclusion`、`absence`、`question`、`guidance`、`derivation`、`source`）以及与之对应的 Markdown 报告，其中每条结论均引用其获准入的来源。

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可可豁免 AGPL 源码共享义务——详见 [mailwoman.post/license](https://mailwoman.post/license)。
