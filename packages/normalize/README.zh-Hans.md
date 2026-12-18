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

# @mailwoman/normalize

面向邮政地址的确定性文本规范化工具。清理 Unicode 形式、标点符号、CJK 字符、逗号间距和空白字符，同时维护精确映射回原始字符串的 `offsetMap`。

## 安装

```sh
npm install @mailwoman/normalize
```

## 快速开始

```ts
import { normalize } from "@mailwoman/normalize"

const result = normalize("123  Main   St.,Mountain View")
console.log(result.normalized) // "123 Main St., Mountain View"
console.log(result.offsetMap[4]) // 5 (character index in raw input)
```

每一步变换都会更新 `offsetMap`，确保下游分词器和解析器始终能够报告调用方原始文本中的准确偏移区间。

## 变换步骤

`normalize(raw, opts?)` 按顺序组合以下纯函数、确定性处理阶段：

| 阶段                                  | 默认状态 | 作用                                                    |
| ------------------------------------- | -------- | ------------------------------------------------------- |
| Unicode NFC（`applyNFC`）             | 开启     | 标准 Unicode 合成（设置 `skipNFC: true` 可关闭）        |
| CJK 规范化（`applyCjkNormalization`） | 开启     | 折叠全角 ASCII 与表意空格，并处理日本邮政符号 `〒`      |
| 标点符号（`applyPunctuation`）        | 开启     | 规范化弯引号和破折号，同时保留撇号                      |
| 逗号间距                              | 开启     | 在紧邻文本的逗号后插入空格                              |
| 空白字符（`collapseWhitespace`）      | 开启     | 折叠连续空格、制表符与不间断空格，并修剪首尾空白        |
| 缩写展开（`expandAbbreviations`）     | 可选     | 当 `expandAbbreviations: true` 时展开标准街道与方位缩写 |
| 大小写折叠                            | 可选     | 当 `caseFold: true` 时应用感知区域设置的小写转换        |

你也可以直接从 `@mailwoman/normalize` 导入单项变换（`applyNFC`、`applyCjkNormalization`、`applyPunctuation`、`collapseWhitespace`、`expandAbbreviations`）以及偏移映射工具（`composeMaps`、`identityMap`）。

## 相关包

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — 结构化查询形态与邮政编码分析
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — 分阶段运行时流水线协调器
- [Mailwoman 文档](https://mailwoman.post)

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可可免除 AGPL 源码公开义务——详见 [mailwoman.post/license](https://mailwoman.post/license)。
