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

# @mailwoman/libpostal

基于 Mailwoman 的神经地址解析器运行兼容 libpostal 的 `/parse` 与 `/expand` HTTP API，无需 C 工具链、原生 `libpostal` 编译或地名词典。

一条命令即可启动服务器，并将现有的 `libpostal` HTTP 客户端直接指向它。

## 快速开始

```sh
npx @mailwoman/libpostal serve --port 8081
```

```sh
curl -s "http://localhost:8081/parse?query=1600+Pennsylvania+Ave+NW,+Washington+DC+20500"
# [
#   {"label":"house_number","value":"1600"},
#   {"label":"road","value":"Pennsylvania Ave NW"},
#   {"label":"city","value":"Washington"},
#   {"label":"state","value":"DC"},
#   {"label":"postcode","value":"20500"}
# ]
```

或在 Node.js 项目中安装：

```sh
npm install @mailwoman/libpostal @mailwoman/api-kit
```

## 端点

| 端点            | libpostal 对应功能                             |
| --------------- | ---------------------------------------------- |
| `/`             | 包含端点索引与示例的 HTML 首页                 |
| `/parse`        | `parse_address` — 有序 `[{ label, value }]` 对 |
| `/expand`       | `expand_address` — 确定性的标准化变体          |
| `/openapi.json` | 实时 OpenAPI 3.1 文档                          |

`/parse` 与 `/expand` 均支持 `GET` 查询字符串和 `POST` JSON 请求体。`/parse` 通过 `COMPONENT_TO_LIBPOSTAL` 将 Mailwoman 的 `ComponentTag` 标签映射为 libpostal 标签（`street` → `road`、`locality` → `city`、`region` → `state` 等）。

Mailwoman 的标准化过程是确定性的，因此 `/expand` 返回原始输入以及其标准化和缩写展开形式，而不是 libpostal 的概率型多变体假设。

## 嵌入自有服务器

`createLibpostalApp` 返回符合标准 Web `fetch` 接口的 Hono 应用，可直接运行在 Node.js、Cloudflare Workers、Deno 或 Bun 中：

```ts
import { serveNode } from "@mailwoman/api-kit"
import { createLibpostalApp, type LibpostalEngine } from "@mailwoman/libpostal"

const engine: LibpostalEngine = {
	async parse(query) {
		/* return [{ classification, value }] from your parser */
	},
}

const app = createLibpostalApp(engine)
serveNode({ fetch: app.fetch, port: 8081, hostname: "0.0.0.0" })
```

面向浏览器客户端默认启用宽松 CORS（`Access-Control-Allow-Origin: *`）。当由反向代理处理 CORS 时，可通过 `--no-cors`（或 `createLibpostalApp(engine, { cors: false })`）将其禁用。

## 数据来源

由于 libpostal 仅返回不含坐标的解析与展开结果，`@mailwoman/libpostal` 不读取任何地址点图层，也不提供 OpenStreetMap 数据。如需包含来源与署名字段的地理编码接口，参见 [HTTP 接口参考](https://mailwoman.post/reference/http)。

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可免除 AGPL 源码共享义务 — 详见 [mailwoman.post/license](https://mailwoman.post/license)。
