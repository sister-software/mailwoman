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

# @mailwoman/resolver-wof-wasm

基于 [`@sqlite.org/sqlite-wasm`](https://www.npmjs.com/package/@sqlite.org/sqlite-wasm) 构建的浏览器端 Who's On First 地点解析器。可通过多路复用的 HTTP 字节范围请求直接从浏览器查询托管的数 GB 级 SQLite 数据库，或在内存中打开较小的数据库。

## 安装

```sh
npm install @mailwoman/resolver-wof-wasm @sqlite.org/sqlite-wasm
```

## 快速开始

使用 `openRangeDatabase` 通过 HTTP `Range` 请求打开托管候选数据库，并通过 `WOFCandidateTableLookup` 查询：

```ts
import { openRangeDatabase } from "@mailwoman/resolver-wof-wasm/httpvfs/database"
import { WOFCandidateTableLookup } from "@mailwoman/resolver-wof-wasm/httpvfs/resolver"

const database = await openRangeDatabase("https://example.com/candidate.db", "/sqlite")
const lookup = new WOFCandidateTableLookup(database)

const matches = await lookup.findPlace({
	text: "Springfield",
	placetype: "locality",
	country: "US",
	limit: 5,
})

lookup.close()
```

`openRangeDatabase` 的第二个参数是一个同源目录，其中包含预置的 SQLite 运行时文件（`range-worker.js`、`fetch-helper.js` 和 `@sqlite.org/sqlite-wasm`）。在构建期间调用 `@mailwoman/resolver-wof-wasm/host-assets` 中的 `stageSQLiteRuntimeAssets`，即可将这些文件复制到指定位置。数据库托管服务器必须以 `206 Partial Content` 和 `Content-Range` 响应 `Range` 请求。

## 加载策略

- **字节范围读取（`openRangeDatabase`）：** 针对每个预置的运行时 URL，通过单个共享 Web Worker 多路复用已打开的数据库，并由按 64 KiB 分块的 64 MiB LRU 块缓存提供支持。启用跨源隔离（`COOP` 和 `COEP`）时，嵌套的 fetch 辅助脚本会通过 `SharedArrayBuffer` 异步流式传输范围读取。关闭最后一个句柄后，共享 Worker 会终止并释放其 WebAssembly 堆。
- **Worker 整文件读取（`openWholeDatabase`）：** 将紧凑型数据库（包括 `.gz` 文件）一次性拉取到共享 Worker 的内存中，用于单次请求的离线索引。
- **直接内存 FTS5（`loadSlimWOFDatabase` + `WOFWasmPlaceLookup`）：** 将小型 WOF SQLite 文件或 `Uint8Array` 直接加载到 `@sqlite.org/sqlite-wasm` 中，适用于独立静态部署：

```ts
import { loadSlimWOFDatabase, WOFWasmPlaceLookup } from "@mailwoman/resolver-wof-wasm"
import wasmURL from "@sqlite.org/sqlite-wasm/sqlite3.wasm?url"

const { db } = await loadSlimWOFDatabase({ source: "/static/wof.db", wasmURL })
using lookup = new WOFWasmPlaceLookup({ db })

const matches = await lookup.findPlace({ text: "Springfield", placetype: "locality", country: "US" })
```

## 查询器与托管客户端

| 子路径                                          | 作用                                                                                 |
| ----------------------------------------------- | ------------------------------------------------------------------------------------ |
| `@mailwoman/resolver-wof-wasm/httpvfs/database` | `openRangeDatabase`、`openWholeDatabase`、`rangeWorkerMemory`、`isSQLiteReadFailure` |
| `@mailwoman/resolver-wof-wasm/httpvfs/resolver` | `WOFCandidateTableLookup` 与 `makeRangePolygonLookup`                                |
| `@mailwoman/resolver-wof-wasm/host-assets`      | 适用于 Vite 和静态托管平台的 `stageSQLiteRuntimeAssets` 构建辅助工具                 |
| `@mailwoman/resolver-wof-wasm/browser-cascade`  | 与 `@mailwoman/codex` 邮编层级对齐的浏览器图钉选择级联                               |
| `@mailwoman/resolver-wof-wasm/remote/*`         | 面向托管自动补全、几何图形、POI 与街道路由的类型化 HTTP 客户端                       |

## 相关包

- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — 树级解析与一致性校验通道
- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) — Node.js SQLite 对应实现
- [Mailwoman 文档](https://mailwoman.post)

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可免除 AGPL 源代码共享义务 — 详见 [mailwoman.post/license](https://mailwoman.post/license)。Who's On First 数据另行采用 CC-BY 4.0 许可。
