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

# @mailwoman/api-kit

构建符合 Web 标准的 Hono API，具备实时 OpenAPI 3.1/3.0.3 生成、Node.js 托管、一致的错误信封格式以及轻量级延迟指标。

`@mailwoman/api-kit` 为 [`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api)、[`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim)、[`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon) 和 [`@mailwoman/libpostal`](https://www.npmjs.com/package/@mailwoman/libpostal) 提供共享 HTTP 基础组件。领域模式和路由保留在各自所属的包内。

## 安装

```sh
npm install @mailwoman/api-kit @hono/zod-openapi hono
```

## 快速开始

```ts
import { OpenAPIHono } from "@hono/zod-openapi"
import { attachOpenAPIDocs, serveNode } from "@mailwoman/api-kit"

const app = new OpenAPIHono()
// Register routes with app.openapi(...)

attachOpenAPIDocs(app, { title: "my-api", version: "1.0.0" })
serveNode({ fetch: app.fetch, port: 8081, hostname: "0.0.0.0" })
```

`serveNode` 是唯一特定于 Node 的入口点。你的 `OpenAPIHono` 应用仍然是标准的 `fetch` 处理程序，无需修改即可直接部署到 Cloudflare Workers、Deno 或 Bun。

## 包含内容

- **Node 托管（`serveNode`）** — 将任何符合 Web 标准的 `fetch` 应用绑定到 Node HTTP 服务器。
- **OpenAPI 输出器（`attachOpenAPIDocs`、`emitOpenAPIDocuments`）** — 直接从实时路由表提供 `/openapi.json`（OpenAPI 3.1），或同时输出 `{ v31, v30 }` 文档以兼容旧版 3.0.3 代码生成器。
- **请求规范化与限制** — 在校验前规范化 GET 查询参数和 JSON POST 请求体，并共享执行 `bodyLimit`（请求体过大时返回 `413`）。
- **一致的错误与指标** — 通过 `errorResponse` 输出 `{ error, detail? }` 信封，并为 `/metrics` 端点记录分层延迟直方图。
- **OSM 提取防护** — 为挂载 OpenStreetMap 图层的地理编码 API 提供共享的限流、署名和防枚举辅助工具。

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可免除 AGPL 的源码共享义务——详见 [mailwoman.post/license](https://mailwoman.post/license)。
