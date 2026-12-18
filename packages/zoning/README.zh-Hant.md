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

# @mailwoman/zoning

在任意座標處查詢愛爾蘭地方政府已採納的分區規劃計畫。本套件提供以 H3 索引的 SQLite 讀取器與 `zoning-ireland.db` 的本地建置管線，回傳各地方政府原樣的法定分區代碼、全國性 Generalised Zoning Type 對照表、計畫中繼資料與有效期間。

## 安裝

```sh
npm install @mailwoman/zoning
```

需要 Node.js `^24.22.3 || >=26.13.1`。

## 快速開始

```ts
import { ZoningLookup } from "@mailwoman/zoning"

using lookup = new ZoningLookup({
	databasePath: "/path/to/zoning-ireland.db",
})

const reading = lookup.lookup(53.3498, -6.2603)

if (reading.kind === "designated") {
	for (const zone of reading.designations) {
		console.log(zone.jurisdiction.name, zone.localCode, zone.crosswalk?.code, zone.plan.validTo)
	}
}
```

## 功能特性

- **僅依存在性的讀取結果（`designated` 與 `unknown`）：** 當一個或多個已採納計畫多邊形包含該點時回傳 `designated`，否則回傳 `unknown`。缺少多邊形絕不斷言該土地未分區；唯有明確標示為未分區的多邊形才會設定 `unzoned: true`。
- **原樣地方代碼與逐多邊形對照：** 保留每個地方政府的法定 `localCode` 以及全國通用 `IE-GZT` 代碼（`crosswalk`），因為單一地方代碼在不同多邊形上可能對應多個通用類型。
- **完整的計畫中繼資料與重疊區域：** 當 Local Area Plan 與 Development Plan 重疊時回傳全部重疊多邊形，並附帶 `plan.level`（`DP`、`LAP`、`SDZ`）、`validFrom`、`validTo` 與 `currentPlan`。
- **涵蓋愛爾蘭全境：** 涵蓋愛爾蘭共和國 31 個地方政府中來自全國 MyPlan.ie 匯出資料的 30 個地方政府（已發布的匯出資料不包含 Donegal County Council）。

## 建置資料庫

使用 [`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI 在本地建置並驗證 `zoning-ireland.db`：

```sh
# Build the national layer from the published MyPlan.ie export
mailwoman gazetteer build zoning

# Verify against the Department's live feature service
mailwoman gazetteer build zoning --verify
```

## 資料授權與歸屬

本 npm 套件僅散布程式碼。建置產生的 `zoning-ireland.db` 資料庫**僅限本地建置**（`tier: build-local`，`license: NOASSERTION`）且不予再散布，因為 MyPlan.ie 與 `data.gov.ie` 發布的聲明引用了第三方著作權（`© Tailte Éireann. All rights reserved. License No. 2023/OSi_NMA_073`）。

愛爾蘭住房、地方政府與遺產部（Department of Housing, Local Government and Heritage）聲明，Generalised Zoning Types 資料不構成地方法定分區的法律定義。請務必直接向相關地方政府查證具約束力的分區範圍。

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可免除 AGPL 的原始碼分享義務——詳見 [mailwoman.post/license](https://mailwoman.post/license)。
