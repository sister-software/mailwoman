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

# @mailwoman/recognizer

基于 WebAssembly 的声明式语法引擎，用于在自由文本中识别结构化地理格式。通过编译自动机与带类型校验的数据载荷，检测坐标、网格编码、地点标识符、公路编号、结构字段以及查询意图。

按需仅导入应用所需的语法族，从而保持打包体积精简。首次调用即可零配置同步完成识别，在 Cloudflare Workers（`workerd`）上会自动解析为静态 `.wasm` 导入。

## 安装

```sh
npm install @mailwoman/recognizer
```

## 快速开始

```ts
import { createRecognizer } from "@mailwoman/recognizer"
import { coordinates } from "@mailwoman/recognizer/coordinates"
import { spatial } from "@mailwoman/recognizer/spatial"

const recognizer = createRecognizer([coordinates, spatial])
const { recognitions } = recognizer.recognize("37.7749, -122.4194")

for (const match of recognitions) {
	if (match.validation.status === "validated") {
		console.log(match.kind, match.validation.payload)
	}
}
```

## 语法族

每个语法族均位于独立的子路径导出下，附带已编译自动机与 TypeScript 载荷类型声明：

| 子路径                              | 识别内容                                                                                       |
| ----------------------------------- | ---------------------------------------------------------------------------------------------- |
| `@mailwoman/recognizer/coordinates` | 十进制度坐标对、度分秒（DMS）坐标对、带标签坐标对、`geo:` URI 以及地图坐标片段                 |
| `@mailwoman/recognizer/spatial`     | Open Location Codes（Plus Codes）、DIGIPIN、Japan Ouranos Spatial ID v1.2 以及 GeoJSON 对象    |
| `@mailwoman/recognizer/identifiers` | H3 网格单元索引、带前缀的 Geohash、Who's On First ID、Census GEOID 以及 GNIS 引用              |
| `@mailwoman/recognizer/route`       | 覆盖九种地址体系的国家限定高速公路与路线编号                                                   |
| `@mailwoman/recognizer/structure`   | 字符类别、文字系统构成、词元类别、分段以及行政区缩写                                           |
| `@mailwoman/recognizer/intent`      | 空间连接词（`coffee near me`）、场所限定词、路线出口以及可行性意图（纯 TypeScript，无需 WASM） |

## 初始化与追踪

- **零配置默认行为：** 导入 `@mailwoman/recognizer` 不会执行任何 WebAssembly 操作。首次调用 `recognize()` 时会同步实例化内置引擎。
- **显式预加载（`init`）：** 若需异步预加载二进制文件，或在限制同步编译的环境中传入自定义 `WebAssembly.Module`，可调用 `await init()`。
- **诊断与前缀检查：** 向 `recognize()` 传入 `{ trace: true }` 可查看自动机步骤与校验拒绝记录；调用 `prefixStatus()` 可检测部分匹配。

## 相关包

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — 国际邮政编码语法族与 `computeQueryShape`
- [`@mailwoman/spatial`](https://www.npmjs.com/package/@mailwoman/spatial) — 基于上述识别结果构建的坐标数学运算与网格解码器
- [Mailwoman 文档](https://mailwoman.post)

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可可免除 AGPL 源码公开义务——详见 [mailwoman.post/license](https://mailwoman.post/license)。
