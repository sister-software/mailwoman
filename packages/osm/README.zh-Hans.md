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

# @mailwoman/osm

基于 Geofabrik 的 `.osm.pbf` 提取文件，在本地按国家构建并查询 OpenStreetMap 屋顶级地址点数据库。该包仅包含代码，不附带任何 OpenStreetMap 数据字节。

## 安装

```sh
npm install mailwoman @mailwoman/osm
```

需要 Node.js `^24.22.3 || >=26.13.1`。从 `.osm.pbf` 提取文件构建数据库还需要在您的 `PATH` 中安装 GDAL（`ogr2ogr`）。

## 快速开始

通过 [`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI 构建并激活本地按国家划分的数据库：

```sh
# Preview the Geofabrik extract, country outline, and output paths without writing
mailwoman data build osm-address-points --countries NZ --dry-run

# Download, build, validate, and activate the extract for New Zealand
mailwoman data build osm-address-points --countries NZ --activate

# Extract one country clipped from a regional Geofabrik file
mailwoman data build osm-address-points --countries DE --region europe/dach --activate
```

使用 `OSMRegionDatabaseProvider` 以编程方式打开本地构建的提取数据库：

```ts
import { OSMRegionDatabaseProvider } from "@mailwoman/osm"
import { PathBuilder } from "path-ts"

const dataRoot = new PathBuilder("/path/to/mailwoman-data")
using provider = await OSMRegionDatabaseProvider.create(dataRoot)

const { addressPoints } = provider.for("NZ")
```

## 核心功能

- **地址点优先提取：** 写入精确的 `addr:housenumber` 节点坐标和建筑多边形质心，从不根据零散点位合成门牌号范围。
- **有界 LRU 句柄缓存：** `OSMRegionDatabaseProvider` 最多缓存 16 个打开的国家句柄（`maxOpenFiles`），每个文件配备 8 MiB SQLite 页缓存（`cacheSizeKiB`），并同步释放被淘汰的句柄。
- **区域对齐的街道规范化：** 支持面向 `AU`、`CA`、`DE`、`FR`、`GB`、`ID`、`NL`、`NZ`、`PK`、`PL` 和 `VN` 的区域感知街道名折叠（`streetLocaleForOSMCountry`、`supportedOSMCountries`）。
- **国界裁剪：** 按 ADM0 边界裁剪区域级 Geofabrik 提取文件，防止邻国边境城镇渗入某国数据库。
- **许可证策略检查：** 向 `OSMRegionDatabaseProvider.create` 传入 `admit` 回调，或设置 `MAILWOMAN_DATA_POLICY=no-share-alike`，即可在启动时拒绝相同方式共享的数据库。

## OpenStreetMap ODbL 边界与署名

OpenStreetMap 数据依据 [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/)（ODbL）发布。

- **纯代码 npm 包：** 该包不包含任何 OpenStreetMap 提取文件、数据库或测试数据。根据 ODbL 第 2.3(a) 条，用于构建或读取数据库的软件仍受 Mailwoman 代码许可证管辖。
- **本地衍生数据库：** 每个构建出的数据库都是您在本机依据自行下载的 Geofabrik 提取文件创建的 OpenStreetMap 衍生数据库。Mailwoman 不发布预构建的 OpenStreetMap 数据库，且 Mailwoman 的核心地名库不包含任何 OpenStreetMap 数据。
- **署名与相同方式共享义务：** 当您公开使用已构建的 OpenStreetMap 数据库或以其为支撑的公开地理编码服务时，请注明 `© OpenStreetMap contributors` 并链接至 [openstreetmap.org/copyright](https://www.openstreetmap.org/copyright)，同时履行 ODbL 第 4.4 条和第 4.6 条义务。每个构建出的数据库都会在 `layer_manifest` 中记录 `ODbL-1.0`、来源 URL 和 SHA-256 摘要。完整详情请参阅 [OpenStreetMap 署名指南](https://mailwoman.post/resources/osm/attribution)。

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可免除 AGPL 源代码共享义务 — 详见 [mailwoman.post/license](https://mailwoman.post/license)。
