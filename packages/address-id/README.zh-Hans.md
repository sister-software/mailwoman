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

# @mailwoman/address-id

将任意经规范化与地理编码的地址转换为稳定、基于内容寻址的主键，可直接用于 `GROUP BY` 或 `JOIN ON`。同一地点的两条记录无需中心注册表、序列生成器或模糊匹配流程即可生成相同的键。

## 安装

```sh
npm install @mailwoman/address-id
```

## 快速开始

```ts
import { createPostalAddressConcordance, createPostalAddressID, parsePostalAddressID } from "@mailwoman/address-id"

const id = createPostalAddressID({
	address: "10 Rue de Rivoli, 75001 Paris",
	coordinate: { latitude: 48.8566, longitude: 2.3522 },
	country: "FR",
})
// "fr.891fb466257ffff.…"

const concordance = createPostalAddressConcordance({
	address: "100 Congress Ave, Austin, TX 78701",
	coordinate: { latitude: 30.2672, longitude: -97.7431 },
	country: "US",
	region: "TX",
	externalID: "nad-uuid-1234",
	externalSource: "usgov-nad",
})

parsePostalAddressID(concordance.id)
// { country: "us", region: "tx", state: "tx", cell: "89489e34677ffff", hash: "…" }
```

## 键格式

键的格式为 `<cc>[-<region>].<H3-cell>.<hash>`（当省略 `country` 时为 `<state>.<H3-cell>.<hash>`）：

- **范围前缀** — ISO 3166-1 alpha-2 国家/地区代码及可选行政区划（`fr`、`us-tx`、`jp-13`），按范围扫描顺序排列。
- **H3 单元** — 分辨率为 9 的六边形（边长约 174 米），可吸收不同地理编码器之间的微小坐标抖动。
- **内容哈希** — 对经 [`@mailwoman/normalize`](https://www.npmjs.com/package/@mailwoman/normalize) 规范化后的地址取 64 位 SHA-256 前缀，因此大小写和标点差异会生成相同的哈希。

当还需要对拼写错误或残缺记录进行模糊匹配时，可将 `createPostalAddressID` 与 [`@mailwoman/match`](https://www.npmjs.com/package/@mailwoman/match) 配合使用。

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可豁免 AGPL 源码共享义务——详见 [mailwoman.post/license](https://mailwoman.post/license)。
