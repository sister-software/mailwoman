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
