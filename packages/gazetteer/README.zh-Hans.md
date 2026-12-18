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

# @mailwoman/gazetteer

读取 Who's On First (WOF) 记录、比较地名类型粒度、遍历多分支行政层级，并构建驱动 Mailwoman 地理编码器的地理图层。

如需运行时 SQLite 地点查询，请参阅 [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite)。如需地址片段解析，请参阅 [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver)。

## 安装

```sh
npm install @mailwoman/gazetteer
```

需要 Node.js `^24.22.3 || >=26.13.1`。

## 快速开始

### 比较地名类型

```ts
import {
	isAtLeastAsSpecific,
	isStrictlyFiner,
	placetypeSpecificity,
} from "@mailwoman/gazetteer/whosonfirst/placetypes/specificity"

isStrictlyFiner("locality", "region") // true
isAtLeastAsSpecific("locality", "locality") // true
placetypeSpecificity("custom") // null
```

更高的粒度等级表示更精细的地理单元。当任一地名类型未分级时，两个比较辅助函数都会返回 `null`。

### 读取本地 WOF 记录

```ts
import { readWOFFeature, resolveWOFDataDir } from "@mailwoman/gazetteer/whosonfirst/extract-repo"

const dataDir = await resolveWOFDataDir("/data/wof-repos", "admin", "US")

if (dataDir === null) {
	throw new Error("The US administrative repository is missing")
}

const feature = await readWOFFeature(85977539, [dataDir])

if (feature !== null) {
	console.log(feature.properties["wof:name"], feature.properties["wof:placetype"])
}
```

`pluckPlacetypeSpec` 以及核心记录类型（`WOFFeature`、`WOFProperties`、`ParsedWOFPlacetype`）均从包根目录以及 `@mailwoman/gazetteer/whosonfirst/placetypes/admin` 导出。

### 遍历多分支层级

```ts
import { agreedHierarchyAncestors, hierarchyAncestorsInAnyBranch } from "@mailwoman/gazetteer/whosonfirst/hierarchy"

const branches = [
	{ country_id: 1, region_id: 2, county_id: 3, locality_id: 5 },
	{ country_id: 1, region_id: 2, county_id: 4, locality_id: 5 },
]

agreedHierarchyAncestors(5, branches) // [2, 1]
hierarchyAncestorsInAnyBranch(5, branches) // Map { 1 => "country", 2 => "region", 3 => "county", 4 => "county" }
```

## 构建地名录数据库

`@mailwoman/gazetteer/tools/*` 下的构建流水线通过 [`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI 提供：

| 命令                                  | 用途                                                                   |
| ------------------------------------- | ---------------------------------------------------------------------- |
| `mailwoman gazetteer inspect sync`    | 在配置的根目录下克隆或更新 Who's On First 数据仓库。                   |
| `mailwoman gazetteer build admin`     | 导入 WOF、Overture 与 GeoNames 行政数据，并进行丰富、建立索引和验证。  |
| `mailwoman gazetteer build candidate` | 基于行政图层与补充图层构建候选数据库。                                 |
| `mailwoman gazetteer build fts`       | 构建 SQLite 全文搜索索引。                                             |
| `mailwoman gazetteer build fst`       | 构建紧凑的 FST v7 有限状态名称索引（完整格式与仅限解码器的精简格式）。 |
| `mailwoman gazetteer verify`          | 依据清单与结构检查验证已构建的地名录数据库。                           |

设置 `MAILWOMAN_DATA_ROOT` 以指定已构建数据库的存放位置。

## 数据署名

本包仅分发代码。构建生成的地名录数据库结合了包括 Who's On First、GeoNames 和 Overture Maps 在内的上游开放数据集，各自的许可证与署名要求均记录在每个数据库的 `layer_manifest` 中。

## 相关包

- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) 将解析后的地址片段与地名录候选结果进行匹配解析。
- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) 在 Node.js 中查询 SQLite 地点数据库。
- [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm) 提供浏览器端的 SQLite 后端。
- [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) 提供国家参考数据与地址格式规范。

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可可豁免 AGPL 源码共享义务 — 详见 [mailwoman.post/license](https://mailwoman.post/license)。
