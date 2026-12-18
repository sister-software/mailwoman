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

# @mailwoman/filer

依據任意指定日期解析並交叉比對美國寬頻與電信申報主體，串聯 FCC Registration Numbers (FRNs)、Form 499 申報人 ID、BDC 供應商 ID 與企業控股家族。

## 安裝

```sh
npm install @mailwoman/filer
```

需要 Node.js `^24.22.3 || >=26.13.1`。

## 快速開始

```ts
import { familyRollup, filerLookup, toFRN, type FilerDatabase } from "@mailwoman/filer"
import { DatabaseClient } from "@mailwoman/sqlite/client"

using db = new DatabaseClient<FilerDatabase>("/path/to/filer.db", { readOnly: true })

const frn = toFRN("0001753557")

if (frn) {
	const result = await filerLookup(db, { frn, asOf: "2026-01-01" })
	console.log(result.identifiers, result.cluster, result.families)

	const families = await familyRollup(db, { nodeID: result.node.node_id, asOf: "2026-01-01" })
	console.log(families)
}
```

## 功能特色

- **跨識別碼查詢（`filerLookup`）：** 以精確的 `frn`、`form499ID` 或 `bdcProviderID` 查詢，回傳同一實體的關聯識別碼、最新屬性、權威叢集以及衍生的 `primary_frn`。
- **權威與推論關係分離：** 將來自 FCC Form 499 與 BDC 的官方同實體關係，與透過名稱比對或 SEC Exhibit 21 推論而得的連結（`inferred_links`）嚴格區隔，絕不混為一談。
- **時間切片 `asOf` 範圍限定：** 針對每條邊與成員關係評估半開有效期間（`valid_from` 至 `valid_to`），讓查詢能準確重建任意歷史日期生效的申報主體圖譜。
- **企業家族彙整（`familyRollup`）：** 獨立於實體叢集檢視控股、母公司、子公司與管理關係，同時保留每個來源的顯示名稱與不重複成員數。
- **品牌化 FRN 工具（`toFRN`、`isFRN`、`pickPrimaryFRN`）：** 驗證並於左側補零 10 位數 FCC Registration Numbers，並依據近期 Form 499 申報紀錄選出主要 FRN。
- **資料庫建置 SDK（`@mailwoman/filer/sdk/*`）：** 匯入 FCC Form 499 申報人紀錄、BDC 供應商名單與 SEC Exhibit 21 揭露資訊，建立封存且具備溯源追蹤的 `filer.db` SQLite 交叉對照資料庫。

## 資料出處

原始紀錄來自美國政府公開申報資料，由 Federal Communications Commission（Form 499 Filer Database 與 Broadband Data Collection Provider List）及 US Securities and Exchange Commission（EDGAR Exhibit 21）發布。

## 授權

採 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可免除 AGPL 原始碼公開義務——請見 [mailwoman.post/license](https://mailwoman.post/license)。
