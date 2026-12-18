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

# @mailwoman/dictionaries

在 Node 中直接访问内置的多语言地址词典和按国家划分的邮政元数据，无需管理上游下载。可直接解析词典文件路径，或通过一次函数调用读取特定语言的停用词。

## 安装

```sh
npm install @mailwoman/dictionaries
```

## 快速开始

```ts
import { readLibPostalSingleWordStopwords, resourceDictionaryPath, sslAddressSpecsPath } from "@mailwoman/dictionaries"

const stopwords = await readLibPostalSingleWordStopwords("fr")
// Set { "la", "le", "des", … }

const streetTypesFile = resourceDictionaryPath("libpostal", "en", "street_types.txt")
const countryMetadataDir = sslAddressSpecsPath().toString()
```

## 内置数据

- **libpostal 词典** — `libpostal` 下按语言分类的街道类型、方位词、单元词和停用词。
- **Google libaddressinput 元数据** — 通过 `sslAddressSpecsPath()` 获取各国的地址格式和邮政编码规范。
- **精选参考表** — `internal` 下的补充邮政与地名参考表。

所有路径辅助函数均通过包清单进行解析，因此路径在本地检出和已安装的 `node_modules` 中表现完全一致。

## 数据归属

- [libpostal](https://github.com/openvenues/libpostal) 词典 — MIT (© 2015 openvenues)。
- Google [libaddressinput](https://github.com/google/libaddressinput) 地址元数据 — Apache-2.0。
- 衍生自 [Who's On First](https://whosonfirst.org/) 的参考表 — 详见 [whosonfirst.org/docs/licenses](https://www.whosonfirst.org/docs/licenses/)。

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可可豁免 AGPL 源码共享义务——详见 [mailwoman.post/license](https://mailwoman.post/license)。
