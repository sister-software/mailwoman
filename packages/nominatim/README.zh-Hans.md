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

# @mailwoman/nominatim

基于 Mailwoman 运行兼容 Nominatim 的正向与反向地理编码 API — 无需 PostgreSQL，无需 `osm2pgsql` 导入。

将任意现有 Nominatim 客户端（`geopy`、Leaflet、自定义 HTTP 代码）指向 `@mailwoman/nominatim`，即可开箱获得结构化地理编码以及丰富的 OpenCage 风格注释。

## 快速开始

拉取一次全球地名词典，然后启动服务器：

```sh
MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx mailwoman data pull places

MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx @mailwoman/nominatim serve --port 8080
```

从任意 Nominatim 客户端发起查询：

```python
from geopy.geocoders import Nominatim

geo = Nominatim(domain="localhost:8080", scheme="http")
geo.geocode("1600 Pennsylvania Ave NW, Washington DC", addressdetails=True)
geo.reverse((38.8977, -77.0365))
```

或在 Node.js 项目中安装：

```sh
npm install @mailwoman/nominatim @mailwoman/api-kit
```

## 端点

| 端点            | 行为                                        | 状态   |
| --------------- | ------------------------------------------- | ------ |
| `/`             | 包含端点索引与示例查询的 HTML 首页          | 已发布 |
| `/search`       | 自由文本 `q` 与结构化正向地理编码           | 已发布 |
| `/reverse`      | 基于 `lat`/`lon` 的点在多边形内反向地理编码 | 已发布 |
| `/status`       | 健康检查与内置数据库构建日期                | 已发布 |
| `/openapi.json` | 实时 OpenAPI 3.1 文档                       | 已发布 |
| `/lookup`       | 解析已知地点 ID                             | 计划中 |

当数据存在时，`addressdetails=1` 可解析至 `house_number` 和 `road` 级别。需要边输入边搜索的自动补全？请将此包与 [`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon) 搭配使用。

## 嵌入自有服务器

`@mailwoman/nominatim` 与底层引擎解耦，对外暴露标准 Web `fetch` 接口的 Hono 应用：

```ts
import { serveNode } from "@mailwoman/api-kit"
import { createNominatimApp, type NominatimEngine } from "@mailwoman/nominatim"

const engine: NominatimEngine = {/* search, reverse, lookup, status — backed by your Mailwoman pipeline */}

const app = createNominatimApp(engine)
serveNode({ fetch: app.fetch, port: 8080, hostname: "0.0.0.0" })
```

面向浏览器客户端默认启用宽松 CORS（`Access-Control-Allow-Origin: *`）。若位于负责管理 CORS 响应头的反向代理之后，请传入 `--no-cors`（或 `createNominatimApp(engine, { cors: false })`）。

## 丰富注释与数据新鲜度

- **OpenCage 风格 `annotations`：** 包含 DMS、MGRS、geohash、Maidenhead、Mercator 坐标、日出日落时间、朝拜方向、国旗、国际电话区号与货币；在安装对应数据包后，还提供 IANA 时区、UN/LOCODE 与 EU NUTS 代码。
- **内置 `/status` 溯源：** 从各数据库封装的 `layer_manifest` 报告 `data_updated`，并附带原生 `mailwoman.artifacts` 清单，让你随时掌握准确的构建日期。
- **坐标来源与 OSM 署名：** 地址点结果包含 `mailwoman.coordinate_source`。当运维人员在 `$MAILWOMAN_DATA_ROOT/db/osm/` 下挂载本地 OpenStreetMap 图层时，受影响的结果会自动向 `licence` 追加 ODbL 署名。未挂载 OSM 图层的部署绝不会输出 OSM 数据或署名。参见 [HTTP 接口参考](https://mailwoman.post/reference/http)。

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可免除 AGPL 源码共享义务 — 详见 [mailwoman.post/license](https://mailwoman.post/license)。
