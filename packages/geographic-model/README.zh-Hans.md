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
