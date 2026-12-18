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

# @mailwoman/annotations

为任意地理编码坐标补充时区、UN/LOCODE、NUTS 区域、坐标格式（DMS、MGRS、geohash、Maidenhead、Web Mercator）、货币、国家区号与太阳时刻——并一次性序列化为原生 camelCase、兼容 OpenCage 的 JSON 或 schema.org `Place` JSON-LD。

## 安装

```sh
npm install @mailwoman/annotations
```

## 快速开始

```ts
import { composeAnnotators, toOpenCage, toSchemaOrg, type Annotator } from "@mailwoman/annotations"

const flagAnnotator: Annotator = ({ countryCode }) => (countryCode === "US" ? { flag: "🇺🇸" } : {})

const annotate = composeAnnotators([flagAnnotator])
const set = await annotate({ lat: 38.8977, lon: -77.0365, countryCode: "US" })

toOpenCage(set) // { flag: "🇺🇸" }
toSchemaOrg({
	lat: 38.8977,
	lon: -77.0365,
	streetAddress: "1600 Pennsylvania Ave NW",
	locality: "Washington",
	region: "DC",
	postalCode: "20500",
	countryCode: "US",
})
```

## 工作原理

每个数据补充提供方均实现 `Annotator` 签名 `(input: AnnotatorInput) => Partial<AnnotationSet>`，且仅返回自身负责的字段。`composeAnnotators()` 会并发运行所有注释器，将其结果合并到 `emptyAnnotationSet()` 中，并隔离异常，使单个提供方抛出错误时不会破坏整个响应。

现成的注释器作为独立包发布：

- [`@mailwoman/timezone-lookup`](https://www.npmjs.com/package/@mailwoman/timezone-lookup) — IANA 时区与 UTC 偏移量
- [`@mailwoman/nuts-lookup`](https://www.npmjs.com/package/@mailwoman/nuts-lookup) — 欧盟 NUTS 统计区域代码
- [`@mailwoman/un-locode-lookup`](https://www.npmjs.com/package/@mailwoman/un-locode-lookup) — UN/LOCODE 贸易与运输地点代码
- [`@mailwoman/spatial`](https://www.npmjs.com/package/@mailwoman/spatial) 与 [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) — 坐标投影与国家参考元数据

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可免除 AGPL 源码共享义务——详见 [mailwoman.post/license](https://mailwoman.post/license)。
