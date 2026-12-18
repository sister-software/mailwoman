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
