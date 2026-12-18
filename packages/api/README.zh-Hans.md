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

# @mailwoman/api

通过单个轻量级 Hono 应用提供 Mailwoman 的统一 HTTP API 以及符合标准的 OGC API（Common、Features、Search 和 DGGS Part 1），并内置实时 OpenAPI 3.1 文档。

`@mailwoman/api` 与引擎解耦，基于 Web 标准（`fetch`），因此同一应用可在 Node.js、Cloudflare Workers 或 Deno 上运行。与 Mailwoman 的直接替代兄弟包（[`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim)、[`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon) 和 [`@mailwoman/libpostal`](https://www.npmjs.com/package/@mailwoman/libpostal)）不同，其原生路由采用严格的 Zod 校验模式与一致的 JSON 响应结构。

## 安装

```sh
npm install @mailwoman/api @mailwoman/api-kit
```

## 快速开始

```ts
import { createMailwomanAPI, type MailwomanAPIEngine } from "@mailwoman/api"
import { serveNode } from "@mailwoman/api-kit"

const engine: MailwomanAPIEngine = {
	parse: async (address, opts) => {
		/* return { input, components, tree, debug } from your Mailwoman pipeline */
	},
	geocode: async (address) => {
		/* return GeocodeResult */
	},
}

const app = createMailwomanAPI(engine)
serveNode({ fetch: app.fetch, port: 9895, hostname: "0.0.0.0" })
```

`MailwomanAPIEngine` 中的每个方法都是可选的。未提供的方法会返回 `501`（`/parse`）或 `503`（`/geocode`、`/batch`、`/reverse`、`/resolve`、`/reload`）。`/format` 已通过 [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) 在包内直接接线，无需任何引擎方法即可工作。

如果仅需 OGC 服务器，请从 `@mailwoman/api` 或 `@mailwoman/api/ogc` 导入 `createOGCApp`。

## 端点

### 原生 Mailwoman 路由

| 端点            | 方法      | 请求体 / 查询参数                              | 缺少引擎方法时的响应     |
| --------------- | --------- | ---------------------------------------------- | ------------------------ |
| `/parse`        | GET, POST | `{ address, debug? }` 或 `?address=`           | `501`                    |
| `/parse/batch`  | POST      | `{ addresses: string[], debug?, input_mode? }` | `501`                    |
| `/geocode`      | POST      | `{ address }`                                  | `503`                    |
| `/batch`        | POST      | `{ addresses: string[] }`                      | `503`                    |
| `/reverse`      | GET, POST | `{ lat, lon, layers?, limit? }` 或查询参数     | `503`                    |
| `/resolve`      | POST      | `{ tree: AddressTree, opts? }`                 | `503`                    |
| `/reload`       | POST      | —                                              | `503`                    |
| `/format`       | POST      | `{ components, country, options? }`            | 始终可用                 |
| `/health`       | GET       | —                                              | `200`（状态 + 运行时长） |
| `/metrics`      | GET       | —                                              | 始终可用                 |
| `/openapi.json` | GET       | —                                              | 始终可用                 |

### OGC API 路由（Common、Features、Search、DGGS Part 1）

传入 `options.ogc` 时自动挂载：

| 端点                             | 方法 | 查询参数                           | 说明                         |
| -------------------------------- | ---- | ---------------------------------- | ---------------------------- |
| `/`                              | GET  | `?f=json\|html`                    | OGC 着陆页                   |
| `/conformance`                   | GET  | `?f=json\|html`                    | OGC 一致性类                 |
| `/api`                           | GET  | `?f=json`                          | OGC OpenAPI 3.1 文档         |
| `/collections`                   | GET  | `?f=json\|html`                    | 已注册集合                   |
| `/collections/{id}`              | GET  | `?f=json\|html`                    | 单个集合摘要                 |
| `/collections/{id}/items`        | GET  | `?bbox=&limit=&offset=&f=`         | 可选启用（`ogc.serveItems`） |
| `/search`                        | GET  | `?q=&collections=&bbox=&limit=&f=` | OGC API Search               |
| `/dggs`                          | GET  | `?f=json\|html`                    | DGGS Part 1 目录             |
| `/dggs/{dggrsId}`                | GET  | `?f=json\|html`                    | DGGRS 元数据                 |
| `/dggs/{dggrsId}/zones/{zoneId}` | GET  | `?f=json\|html`                    | 分区摘要                     |

所有错误响应都返回 `{ error: string, detail?: string }`。请求校验失败会映射到同一结构，而不是直接暴露原始 Zod 错误。

## 选项

向 `createMailwomanAPI(engine, options?)` 传入第二个参数：

- `cors` — 默认发送宽松的 CORS 响应头（`Access-Control-Allow-Origin: *`、`GET, POST, OPTIONS`）。若位于负责处理 CORS 的反向代理之后，请设为 `false`。
- `bodyLimitBytes` — 在缓冲前限制请求体大小（默认 `2 MiB`，超限时返回 `413`）。
- `batchMax` — 限制 `POST /batch` 和 `POST /parse/batch` 中 `addresses` 的长度（默认 `500`，超限时返回 `413`）。
- `osmProtection` — 配置按客户端键的速率限制与每日配额（`rateLimit`）、顺序门牌号枚举日志记录（`enumeration`）、批量接口排除（`excludeFromBatch`，默认 `true`）以及自定义客户端键提取（`clientKey`）。
- `ogc` — 使用你的 `OGCEngine`、可选 `baseURL`、可选 `dggsLayerReader` 以及可选启用的 `serveItems`（默认 `false`）挂载 OGC API Common、Features、Search 和 DGGS Part 1 路由。

## 坐标来源与 OpenStreetMap 防护机制

每个 `GeocodeResult` 都会在 `coordinate_source` 中原样标明其来源名录（行政中心点、场所或 Plus Codes 为 `null`）：

```json
{
	"resolution_tier": "address_point",
	"coordinate_source": { "source": "openstreetmap:nz", "release": "2026-08-06" }
}
```

当所连接的引擎返回 `openstreetmap:` 结果或佐证时，`@mailwoman/api` 会自动执行四项防护措施，同时不改变非 OSM 层级的行为：

- **按键速率限制与配额：** 将每个客户端键限制为每分钟 60 条、每日 1,000 条来自 OSM 的结果（超限时返回 `429` 并附带 `Retry-After`）。
- **批量排除：** 在 `POST /batch` 上传递 `excludeOSMSources: true`，并剥离次级 OSM 佐证。
- **HTTP 与 JSON 署名：** 附加 `X-Data-Attribution`、`Link: <https://www.openstreetmap.org/copyright>; rel="copyright"` 以及每条结果的 `attribution` 对象。
- **顺序枚举日志记录：** 在有界 LRU 内存中跟踪每条街道的不重复门牌号，并记录 `osm_enumeration_suspected` 警告。

## 指标

`POST /geocode` 和 `POST /batch` 通过 [`@mailwoman/api-kit`](https://www.npmjs.com/package/@mailwoman/api-kit) 记录耗时快照。`GET /metrics` 暴露实时延迟分位数和按层级统计的计数。

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可可豁免 AGPL 源码共享义务——详见 [mailwoman.post/license](https://mailwoman.post/license)。
