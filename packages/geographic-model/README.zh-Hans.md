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

# @mailwoman/geographic-model

以可验证的溯源信息对稳定的地理概念、活动可供性以及外部词表映射进行建模——编译为确定性的 O(1) 查找产物，绝不将排序权重混入你的语义层。

## 安装

```sh
npm install @mailwoman/geographic-model
```

## 快速开始

加载随包分发的已编译模型，直接查询概念、祖先概念和外部映射：

```ts
import { createGeographicModelIndex, toConceptID } from "@mailwoman/geographic-model"
import { readCompiledGeographicModel } from "@mailwoman/geographic-model/packaged"

const model = await readCompiledGeographicModel()
const index = createGeographicModelIndex(model)

const pharmacy = toConceptID("pharmacy")
index.concept(pharmacy) // ConceptRecord
index.ancestorsOf(pharmacy) // ["establishment", "healthcare_facility", "place"]
index.derivedFactsAbout(pharmacy) // inherited and derived facts with full input provenance
```

## 模式与编译器

在查询期无需图遍历，直接校验并编译你自己的地理模型文档：

- `validateGeographicModelDocument(input)` 和 `parseGeographicModelDocument(input)` 检查结构、跨表引用、`isA` 环以及反向互易性，并以 JSONPath 位置报告每个问题。
- `compileGeographicModel(input)` 物化传递的 `isA` 继承闭包，并记录生成每条派生事实的全部输入来源。
- `serializeCompiledModel(model)` 输出按码点顺序排列键名的规范、逐字节一致的 JSON。
- `@mailwoman/geographic-model/load` 中的 `loadGeographicModelDirectory(root)` 将 JSON 源文件目录合并为单个经校验的文档。

人工编写的概念、源观测记录与派生事实使用彼此独立的品牌标识符类型，且不包含数值评分字段，从而将世界知识与学习得到的排序模型清晰分离。

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可免除 AGPL 的源码共享义务——详见 [mailwoman.post/license](https://mailwoman.post/license)。
