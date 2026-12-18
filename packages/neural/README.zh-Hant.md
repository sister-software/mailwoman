<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-1d40bc?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/neural

[Mailwoman](https://mailwoman.post) 的神經網路地址分類器執行時期。它結合 byte-stem 或子詞編碼、軟特徵通道以及 Viterbi 或半馬可夫解碼，搭配預先建置的 Rust N-API 原生擴充模組（`neural-infer-node`）與適用於 Node、瀏覽器及 Cloudflare Workers 的嵌入式 Rust `wasm32-simd128` 備援核心，並可選配 `onnxruntime-node` 以支援舊版字元級、fp32 與非 CPU 模型。

## 安裝

```sh
npm install @mailwoman/neural @mailwoman/neural-weights-en-us
```

`onnxruntime-node` 為選用套件。預設的 byte-stem 權重會透過內建的 Rust N-API 擴充模組執行（並自動備援至 WebAssembly SIMD）。僅在載入舊版字元級權重（`@mailwoman/neural-weights-cjk`、`ja-jp`、`zh-cn`）、未量化 fp32 檢查點或非 CPU 執行提供者時，才需安裝 `onnxruntime-node`。

## 快速開始

載入已安裝的權重套件，並將地址解析為結構化的 `AddressTree`：

```ts
import { NeuralAddressClassifier } from "@mailwoman/neural"

const classifier = await NeuralAddressClassifier.loadFromWeights({ locale: "en-US" })
const tree = await classifier.parse("1600 Amphitheatre Parkway, Mountain View, CA 94043")

console.log(tree.roots)
```

若要明確指定產物路徑並嚴格驗證模型卡中的通道需求，請使用 `createScorer`：

```ts
import { createScorer } from "@mailwoman/neural"

const classifier = await createScorer({
	modelPath: "/path/to/model.onnx",
	tokenizerPath: "/path/to/tokenizer.model",
	modelCardPath: "/path/to/model-card.json",
})

const tree = await classifier.parse("10 Downing Street, London SW1A 2AA")
```

## 執行環境

- **Node.js（`@mailwoman/neural/native/runner`、`@mailwoman/neural/onnx-runner`）：** 預設透過內建的 `neural-infer-node` Rust N-API 擴充模組執行 byte-stem 模型（自動備援至 WebAssembly SIMD），或透過選用的 `onnxruntime-node` 執行舊版字元級、fp32 與非 CPU 計算圖。
- **瀏覽器與 Cloudflare Workers（`@mailwoman/neural/web/wasm-runner`、`@mailwoman/neural/wasm/source`）：** 在 `neural-infer-simd.wasm` 中執行封裝的 `MWN1` int8 權重，並提供自動純量備援（`neural-infer.wasm`）。於 Cloudflare Workers（`workerd`）環境下，`@mailwoman/neural/wasm/source` 會解析為靜態 `.wasm` 匯入。

## 公開匯出

| 匯入路徑                                   | 主要匯出                                                                                                                                                                                             |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@mailwoman/neural`                        | `NeuralAddressClassifier`, `ScriptRoutedClassifier`, `createScorer`, `MailwomanTokenizer`, `resolveWeights`, `viterbi`, `softmax`, `buildBIOTransitionMask`, `AnchorInference`, `GazetteerInference` |
| `@mailwoman/neural/onnx-runner`            | `ONNXRunner`                                                                                                                                                                                         |
| `@mailwoman/neural/native/runner`          | `NativeNeuralRunner`                                                                                                                                                                                 |
| `@mailwoman/neural/web/wasm-runner`        | `WebNeuralWASMRunner`                                                                                                                                                                                |
| `@mailwoman/neural/mwn1/format`            | `packMWN1`, `isMWN1Bytes`                                                                                                                                                                            |
| `@mailwoman/neural/latn/packed-string-map` | `PackedStringMap`（零複製 `PSM1` 二進位字串表）                                                                                                                                                      |
| `@mailwoman/neural/wasm/source`            | 依執行環境區分的 `.wasm` 載入器（`node`、瀏覽器與 `workerd`）                                                                                                                                        |

## 模型卡通道強制驗證

`createScorer` 會讀取 `model-card.json` 的 `requires` 區塊；若任一必要特徵通道無法提供，便會擲出錯誤。僅於刻意進行消融實驗時才傳入明確的 `overrides`。

## 相關套件

- [`mailwoman`](https://www.npmjs.com/package/mailwoman) — 完整的 CLI 與高階地址解析器
- [`@mailwoman/mtf`](https://www.npmjs.com/package/@mailwoman/mtf) — 供 `MailwomanTokenizer` 使用的 Rust 編譯 WebAssembly 子詞斷詞器
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — 管線協調器與 `AddressTree` 解碼器
- [Mailwoman 文件](https://mailwoman.post)

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可豁免 AGPL 的原始碼公開義務 — 請參閱 [mailwoman.post/license](https://mailwoman.post/license)。
