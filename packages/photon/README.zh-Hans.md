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

# @mailwoman/photon

基于 Mailwoman 提供兼容 Photon 的自动补全与反向地理编码 API，返回 GeoJSON `FeatureCollection` 响应 — 无需 Elasticsearch。

可将 `@mailwoman/photon` 接入 `leaflet-control-geocoder` 或 [`@mailwoman/maplibre-geocoder`](https://www.npmjs.com/package/@mailwoman/maplibre-geocoder) 等地图搜索组件，或与 [`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim) 搭配以实现结构化查询。

## 快速开始

拉取一次全球地名词典，然后启动服务器：

```sh
MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx mailwoman data pull places

MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx @mailwoman/photon serve --port 2322
```

立即测试正向与反向查询：

```sh
curl "http://localhost:2322/api?q=1600+penn&limit=5&lat=38.9&lon=-77"
curl "http://localhost:2322/reverse?lat=38.8977&lon=-77.0365"
```

想在自托管前先体验一下？可以直接测试托管试用端点 [https://photon.mailwoman.post](https://photon.mailwoman.post)。

或在 Node.js 项目中安装：

```sh
npm install @mailwoman/photon @mailwoman/api-kit
```

## 端点

| 端点            | 行为                                                           |
| --------------- | -------------------------------------------------------------- |
| `/`             | 包含端点索引与示例查询的 HTML 首页                             |
| `/api`          | 以 GeoJSON `FeatureCollection` 返回正向与即时输入补全地理编码  |
| `/reverse`      | 以 GeoJSON `FeatureCollection` 返回基于 `lat`/`lon` 的反向查询 |
| `/openapi.json` | 实时 OpenAPI 3.1 文档                                          |

查询会通过 Mailwoman 的 FST 自动补全层以及先解析后定位流水线执行。

## 嵌入自有服务器

`@mailwoman/photon` 对外暴露标准 Web `fetch` 接口的 Hono 应用：

```ts
import { serveNode } from "@mailwoman/api-kit"
import { createPhotonApp, type PhotonEngine } from "@mailwoman/photon"

const engine: PhotonEngine = {/* search, reverse — backed by your Mailwoman pipeline */}

const app = createPhotonApp(engine)
serveNode({ fetch: app.fetch, port: 2322, hostname: "0.0.0.0" })
```

面向浏览器地图组件默认启用宽松 CORS（`Access-Control-Allow-Origin: *`）。当由反向代理统一管理 CORS 响应头时，可通过 `--no-cors`（或 `createPhotonApp(engine, { cors: false })`）将其关闭。

## 坐标来源与 OSM 署名

从地址点或道路插值登记表解析出的主要素包含 `mailwoman.coordinate_source` 属性。当运维人员在 `$MAILWOMAN_DATA_ROOT/db/osm/` 下挂载本地 OpenStreetMap 图层时，受影响的要素还会包含 `mailwoman.attribution`（`© OpenStreetMap contributors, ODbL 1.0, https://www.openstreetmap.org/copyright`），供地图署名控件使用。未挂载 OSM 图层的部署绝不会输出 OSM 数据或署名。参见 [HTTP 接口参考](https://mailwoman.post/reference/http)。

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可免除 AGPL 源码共享义务 — 详见 [mailwoman.post/license](https://mailwoman.post/license)。
