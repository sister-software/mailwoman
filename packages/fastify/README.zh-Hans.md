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

# @mailwoman/fastify

只需一次插件注册，即可为任意 Fastify 5 应用添加本地地址解析、地理编码和 POI 搜索功能 — 无需外部地理编码服务。

注册 `@mailwoman/fastify` 可挂载与 [`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api) 一致的 `/parse`、`/geocode`、`/poi` 和 `/health` 路由，并提供带类型定义的 `fastify.mailwoman` 装饰器以便直接编程调用。

## 安装

```sh
npm install @mailwoman/fastify fastify
```

## 快速开始

```ts
import mailwomanFastify from "@mailwoman/fastify"
import Fastify from "fastify"

const app = Fastify()
await app.register(mailwomanFastify, {
	prefix: "/geo",
	candidateDatabasePath: "/data/wof/candidate.db",
})
await app.listen({ port: 8080 })
```

```sh
curl -sX POST http://localhost:8080/geo/geocode \
  -H "content-type: application/json" \
  -d '{"address":"350 5th Ave, New York, NY 10118"}'
```

## 路由

所有路由均与 `@mailwoman/api` 共用请求和响应模式：

| 路由            | 请求体 / 查询参数          | 响应                                                      |
| --------------- | -------------------------- | --------------------------------------------------------- |
| `POST /parse`   | `{ address, input_mode? }` | 解析后的组件与结构树（`debug` 为 `null`）                 |
| `GET /parse`    | `?address=`                | 与 `POST /parse` 相同                                     |
| `POST /geocode` | `{ address, input_mode? }` | `GeocodeResult`（坐标、解析层级、行政层级、排序候选结果） |
| `POST /poi`     | `{ query }`                | POI 意图与结果（未设置 `poiDatabasePath` 时返回 `501`）   |
| `GET /health`   | —                          | `{ status, uptime_s, version }`                           |

缺少或空白的 `address` 或 `query` 输入将返回 `400 { error, detail }`。

## 编程式装饰器

可在任意 Fastify 处理程序中直接调用同一引擎：

```ts
const parsed = await app.mailwoman.parse("350 5th Ave, New York, NY 10118")
const geo = await app.mailwoman.geocode("Paris", { defaultCountry: "US" })
const poi = await app.mailwoman.poi("coffee near Union Square")
```

`geocode(text, options?)` 支持按次调用传入请求选项：

| 选项             | 类型                                      | 效果                                   |
| ---------------- | ----------------------------------------- | -------------------------------------- |
| `inputMode`      | `"auto"`、`"formatted"` 或 `"fragmented"` | 解析时使用的输入格式风格               |
| `bias`           | `Array<{ lat, lon, weight? }>`            | 解析器优先匹配其附近的坐标点           |
| `parentPlace`    | `{ id, source, strength }`                | 为本次查询的每次查找限定范围的上级地点 |
| `defaultCountry` | ISO 3166-1 alpha-2 代码                   | 仅作用于本次调用的国家/地区过滤器      |

## 插件选项

插件在收到首个请求时延迟初始化引擎，并在 Fastify 关闭时自动释放。

| 选项                    | 类型               | 用途                                                                              |
| ----------------------- | ------------------ | --------------------------------------------------------------------------------- |
| `candidateDatabasePath` | `string`           | `candidate.db` 路径。启用跨 `$MAILWOMAN_DATA_ROOT` 下已安装图层的完整地理编码会话 |
| `resolveDatabasePath`   | `string`           | 当候选地名录无法解析时使用的 WOF 行政区划回退数据库                               |
| `poiDatabasePath`       | `string`           | `poi.db` 路径。启用 `POST /poi` 和 `app.mailwoman.poi`                            |
| `locale`                | `string`           | 为此次注册固定权重区域设置（如需多个区域设置，可在不同前缀下注册多次）            |
| `prefix`                | `string`           | 路由前缀，例如 `"/geo"`                                                           |
| `pipeline`              | `InjectedPipeline` | 预构建的解析函数或测试替身。跳过权重加载，其生命周期由调用方自行管理              |

同时省略 `candidateDatabasePath` 和 `resolveDatabasePath` 时，插件仅加载权重运行：`/parse` 可离线工作，`/geocode` 返回解析后的组件且 `lat` 和 `lon` 为 `null`。

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可可免除 AGPL 源代码共享义务 — 详见 [mailwoman.post/license](https://mailwoman.post/license)。
