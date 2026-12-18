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

# @mailwoman/filer

按任意指定日期解析并交叉引用美国宽带与电信申报主体，关联 FCC Registration Numbers (FRNs)、Form 499 申报人 ID、BDC 服务商 ID 以及企业控股家族。

## 安装

```sh
npm install @mailwoman/filer
```

需要 Node.js `^24.22.3 || >=26.13.1`。

## 快速开始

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

## 核心能力

- **跨标识符查询（`filerLookup`）：** 按精确的 `frn`、`form499ID` 或 `bdcProviderID` 查询，返回同一实体的关联标识符、最新属性、权威聚类及派生 `primary_frn`。
- **权威关系与推断关系分离：** 将 FCC Form 499 和 BDC 中的官方同实体关系与基于名称匹配或 SEC Exhibit 21 的推断链接（`inferred_links`）严格分开，绝不混淆。
- **时间切片 `asOf` 范围限定：** 对每条边和成员关系评估半开有效期区间（`valid_from` 至 `valid_to`），确保查询能精确重建历史某一天生效的申报主体图谱。
- **企业家族汇总（`familyRollup`）：** 独立于实体聚类检视控股、母公司、子公司及管理关系，同时保留每个来源的显示名称和去重成员数。
- **品牌化 FRN 工具（`toFRN`、`isFRN`、`pickPrimaryFRN`）：** 校验并左侧补零 10 位 FCC Registration Numbers，并从近期 Form 499 申报记录中选出主 FRN。
- **数据库构建 SDK（`@mailwoman/filer/sdk/*`）：** 将 FCC Form 499 申报人记录、BDC 服务商列表及 SEC Exhibit 21 披露文件导入经封装且带溯源跟踪的 `filer.db` SQLite 交叉映射库。

## 数据署名

源记录来自美国政府公开申报文件，由 Federal Communications Commission（Form 499 Filer Database 与 Broadband Data Collection Provider List）和 US Securities and Exchange Commission（EDGAR Exhibit 21）发布。

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可免除 AGPL 的源码共享义务——详见 [mailwoman.post/license](https://mailwoman.post/license)。
