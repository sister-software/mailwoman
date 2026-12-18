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

# @mailwoman/neural

[Mailwoman](https://mailwoman.post) 的神经网络地址分类器运行时。它将 byte-stem 或子词编码、软特征通道和 Viterbi 或半马尔可夫解码与预构建的 Rust N-API 原生插件（`neural-infer-node`）以及面向 Node、浏览器和 Cloudflare Workers 的嵌入式 Rust `wasm32-simd128` 回退内核相结合，并可选支持 `onnxruntime-node` 以运行旧版字符级、fp32 及非 CPU 模型。

## 安装

```sh
npm install @mailwoman/neural @mailwoman/neural-weights-en-us
```

`onnxruntime-node` 为可选依赖。默认的 byte-stem 权重通过内置的 Rust N-API 插件运行（并自动回退至 WebAssembly SIMD）。仅当加载旧版字符级权重（`@mailwoman/neural-weights-cjk`、`ja-jp`、`zh-cn`）、未量化 fp32 检查点或非 CPU 执行提供程序时，才需要安装 `onnxruntime-node`。

## 快速开始

加载已安装的权重包，并将地址解析为结构化的 `AddressTree`：

```ts
import { NeuralAddressClassifier } from "@mailwoman/neural"

const classifier = await NeuralAddressClassifier.loadFromWeights({ locale: "en-US" })
const tree = await classifier.parse("1600 Amphitheatre Parkway, Mountain View, CA 94043")

console.log(tree.roots)
```

如需显式指定产物路径并严格校验模型卡中的通道要求，请使用 `createScorer`：

```ts
import { createScorer } from "@mailwoman/neural"

const classifier = await createScorer({
	modelPath: "/path/to/model.onnx",
	tokenizerPath: "/path/to/tokenizer.model",
	modelCardPath: "/path/to/model-card.json",
})

const tree = await classifier.parse("10 Downing Street, London SW1A 2AA")
```

## 运行时环境

- **Node.js（`@mailwoman/neural/native/runner`、`@mailwoman/neural/onnx-runner`）：** 默认通过内置的 `neural-infer-node` Rust N-API 插件运行 byte-stem 模型（自动回退到 WebAssembly SIMD），或通过可选的 `onnxruntime-node` 运行旧版字符级、fp32 及非 CPU 计算图。
- **浏览器与 Cloudflare Workers（`@mailwoman/neural/web/wasm-runner`、`@mailwoman/neural/wasm/source`）：** 在 `neural-infer-simd.wasm` 中运行打包的 `MWN1` int8 权重，并自动回退到标量版本（`neural-infer.wasm`）。在 Cloudflare Workers（`workerd`）中，`@mailwoman/neural/wasm/source` 解析为静态 `.wasm` 导入。

## 公共导出

| 导入路径                                   | 主要导出                                                                                                                                                                                             |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@mailwoman/neural`                        | `NeuralAddressClassifier`, `ScriptRoutedClassifier`, `createScorer`, `MailwomanTokenizer`, `resolveWeights`, `viterbi`, `softmax`, `buildBIOTransitionMask`, `AnchorInference`, `GazetteerInference` |
| `@mailwoman/neural/onnx-runner`            | `ONNXRunner`                                                                                                                                                                                         |
| `@mailwoman/neural/native/runner`          | `NativeNeuralRunner`                                                                                                                                                                                 |
| `@mailwoman/neural/web/wasm-runner`        | `WebNeuralWASMRunner`                                                                                                                                                                                |
| `@mailwoman/neural/mwn1/format`            | `packMWN1`, `isMWN1Bytes`                                                                                                                                                                            |
| `@mailwoman/neural/latn/packed-string-map` | `PackedStringMap`（零拷贝 `PSM1` 二进制字符串表）                                                                                                                                                    |
| `@mailwoman/neural/wasm/source`            | 面向不同运行时的 `.wasm` 加载器（`node`、浏览器与 `workerd`）                                                                                                                                        |

## 模型卡通道校验

`createScorer` 会读取 `model-card.json` 中的 `requires` 块；若任一必需特征通道无法供给，将抛出错误。仅在进行有意消融实验时传入显式 `overrides`。

## 相关包

- [`mailwoman`](https://www.npmjs.com/package/mailwoman) — 完整的 CLI 与高级地址解析器
- [`@mailwoman/mtf`](https://www.npmjs.com/package/@mailwoman/mtf) — 供 `MailwomanTokenizer` 使用的 Rust 编译 WebAssembly 子词分词器
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — 流水线协调器与 `AddressTree` 解码器
- [Mailwoman 文档](https://mailwoman.post)

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可可豁免 AGPL 的源码公开义务 — 详见 [mailwoman.post/license](https://mailwoman.post/license)。
