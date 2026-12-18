<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-active.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/ban

通过法国官方的 Base Adresse Nationale (BAN) 名录为全法国提供建筑屋顶级地址点精度。本包提供面向 Mailwoman 地理编码器的 SQLite 提取读取器，以及可从政府开放 CSV 转储文件构建国家级数据库的流式导入 SDK。

## 安装

```sh
npm install @mailwoman/ban
```

需要 Node.js `^24.22.3 || >=26.13.1`。

## 快速开始

```ts
import { BANRegionDatabaseProvider } from "@mailwoman/ban"
import { PathBuilder } from "path-ts"

const dataRoot = new PathBuilder("/path/to/mailwoman-data")
using provider = await BANRegionDatabaseProvider.create(dataRoot)

const { addressPoints } = provider.for("FR")
```

在启动时调用一次 `BANRegionDatabaseProvider.create(dataRoot)`，以便提供程序异步探测磁盘上的数据提取文件，并在地理编码期间同步响应 `provider.for(country)`。

## 覆盖范围与功能

- **覆盖法国全境：** 基于约 2600 万条官方 BAN 记录，覆盖法国本土（`FR`）及其五个海外省（`GP`、`MQ`、`GF`、`RE`、`YT`）。
- **屋顶与街道双层级：** 打开 `address-points-fr.db` 进行精确门牌号查询，并可选打开 `street-centroids-fr.db` 用于仅街道查询。
- **区域匹配的街道键：** 导出 `banExtractCountryFor`、`streetLocaleForBANCountry` 和 `supportedBANCountries`，确保构建与查询阶段的规范化保持一致。
- **CSV 导入 SDK：** `@mailwoman/ban/sdk/*` 无需外部数据库工具即可逐行流式解析分号分隔的 `adresses-<dept>.csv` 与 `.csv.gz` 转储文件，保留 `lieu-dit` 地名并将输出数据库封装为只读。

## 获取 BAN 源文件

使用 [`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI 下载最新的各省 CSV 转储文件：

```sh
mailwoman corpus fetch ban
```

构建好的数据库位于 Mailwoman 地名词典旁的 `$MAILWOMAN_DATA_ROOT/db/ban/` 目录下，在解析时优先级高于社区 OpenStreetMap 提取数据。

## 数据署名

本 npm 包仅发布代码，不包含任何 BAN 数据字节。BAN 数据由法国政府（`adresse.data.gouv.fr`）依据 **Licence Ouverte / Open Licence 2.0 (Etalab)** 协议发布，允许商业与非商业再利用且无相同方式共享义务。展示由 BAN 数据库解析的结果时，请显示以下署名信息：

> © les contributeurs de la Base Adresse Nationale (adresse.data.gouv.fr)

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可免除 AGPL 源码共享义务——请参阅 [mailwoman.post/license](https://mailwoman.post/license)。
