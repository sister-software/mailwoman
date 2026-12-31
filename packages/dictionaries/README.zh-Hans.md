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
