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

# @mailwoman/dossier

不動産レコード、空間レイヤーの計測値、事業者の提供可否届出から、監査可能な特定時点（ポイント・イン・タイム）の建物ドシエを組み立てます。すべての結論はその根拠となるソースレコードを引用し、すべての欠落は解決に必要なレコードと対になった明示的な未解決質問として表出します。

## インストール

```sh
npm install @mailwoman/dossier
```

Node.js `^24.22.3 || >=26.13.1` が必要です。

## クイックスタート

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

## 機能

- **厳格な `asOf` 採択：** ソースの `availableAt` 日付に基づいて厳格にレコードを採択するため、過去のドシエに基準日以降に公開された情報が混入することはありません。
- **事前検証（`validateRecords`）：** ドシエ構築前に、孤立したエンティティ・ソース・主張の参照、重複 ID、不正な ISO 日付、範囲外の座標を検出し、利用可能日の欠落や未記載ソースを警告として報告します。
- **根拠付きの主張と導出：** 8 つの独立した軸にわたり観測・導出・推論の主張を追跡し、すべての前提主張が採択されている場合に限り導出主張を採択します。
- **配置とレイヤー計測値：** 明示的な建物主体、または採択済みの領域帰属（`census-block:<GEOID>`、H3 セル、郵便番号）によって空間レイヤーの計測値を紐付け、一致しない計測値は `unplaced` に一覧化します。
- **提供可否例外分析（`explainCheck`）：** 調査済みの不在と `source_present` の不明を区別し、支持・矛盾・不足の証拠を伴う構造化仮説（`identity`、`access`、`capacity`、`installation`、`route`）を構築します。
- **引用付きレポート（`reportLines`、`renderReport`）：** 型付き行レコード（`conclusion`、`absence`、`question`、`guidance`、`derivation`、`source`）と、すべての結論が採択済みソースを引用する対応 Markdown を出力します。

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスでは AGPL のソースコード公開義務が免除されます。詳細は [mailwoman.post/license](https://mailwoman.post/license) を参照してください。
