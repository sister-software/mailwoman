<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-active.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/neural

[Mailwoman](https://mailwoman.post) 向けのニューラル住所分類ランタイムです。byte-stem またはサブワード符号化、ソフト特徴チャネル、Viterbi またはセミマルコフ復号を、ビルド済み Rust N-API アドオン（`neural-infer-node`）および Node・ブラウザ・Cloudflare Workers 向けの組み込み Rust `wasm32-simd128` フォールバックと組み合わせ、レガシー文字単位・fp32・非 CPU モデル向けに任意の `onnxruntime-node` サポートも提供します。

## インストール

```sh
npm install @mailwoman/neural @mailwoman/neural-weights-en-us
```

`onnxruntime-node` は任意です。既定の byte-stem 重みは同梱の Rust N-API アドオン（WebAssembly SIMD への自動フォールバック付き）で動作します。レガシー文字単位の重み（`@mailwoman/neural-weights-cjk`、`ja-jp`、`zh-cn`）、未量子化 fp32 チェックポイント、または非 CPU 実行プロバイダーを読み込む場合のみ `onnxruntime-node` をインストールしてください。

## クイックスタート

インストール済みの重みバンドルを読み込み、住所を構造化された `AddressTree` へと解析します。

```ts
import { NeuralAddressClassifier } from "@mailwoman/neural"

const classifier = await NeuralAddressClassifier.loadFromWeights({ locale: "en-US" })
const tree = await classifier.parse("1600 Amphitheatre Parkway, Mountain View, CA 94043")

console.log(tree.roots)
```

モデルカードの厳密なチャネル検証を伴う明示的なアーティファクトパス指定には、`createScorer` を使用します。

```ts
import { createScorer } from "@mailwoman/neural"

const classifier = await createScorer({
	modelPath: "/path/to/model.onnx",
	tokenizerPath: "/path/to/tokenizer.model",
	modelCardPath: "/path/to/model-card.json",
})

const tree = await classifier.parse("10 Downing Street, London SW1A 2AA")
```

## ランタイム

- **Node.js（`@mailwoman/neural/native/runner`、`@mailwoman/neural/onnx-runner`）：** byte-stem モデルは既定で同梱の `neural-infer-node` Rust N-API アドオン（WebAssembly SIMD への自動フォールバック付き）で実行され、レガシー文字単位・fp32・非 CPU グラフには任意の `onnxruntime-node` を使用します。
- **ブラウザおよび Cloudflare Workers（`@mailwoman/neural/web/wasm-runner`、`@mailwoman/neural/wasm/source`）：** パック済み `MWN1` int8 重みを `neural-infer-simd.wasm` で実行し、自動スカラーフォールバック（`neural-infer.wasm`）を備えます。Cloudflare Workers（`workerd`）では、`@mailwoman/neural/wasm/source` が静的な `.wasm` インポートに解決されます。

## 公開エクスポート

| インポートパス                             | 主なエクスポート                                                                                                                                                                                     |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@mailwoman/neural`                        | `NeuralAddressClassifier`, `ScriptRoutedClassifier`, `createScorer`, `MailwomanTokenizer`, `resolveWeights`, `viterbi`, `softmax`, `buildBIOTransitionMask`, `AnchorInference`, `GazetteerInference` |
| `@mailwoman/neural/onnx-runner`            | `ONNXRunner`                                                                                                                                                                                         |
| `@mailwoman/neural/native/runner`          | `NativeNeuralRunner`                                                                                                                                                                                 |
| `@mailwoman/neural/web/wasm-runner`        | `WebNeuralWASMRunner`                                                                                                                                                                                |
| `@mailwoman/neural/mwn1/format`            | `packMWN1`, `isMWN1Bytes`                                                                                                                                                                            |
| `@mailwoman/neural/latn/packed-string-map` | `PackedStringMap`（ゼロコピー `PSM1` バイナリ文字列テーブル）                                                                                                                                        |
| `@mailwoman/neural/wasm/source`            | ランタイム別 `.wasm` ローダー（`node`、ブラウザ、`workerd`）                                                                                                                                         |

## モデルカードのチャネル強制

`createScorer` は `model-card.json` の `requires` ブロックを読み取り、必須の特徴チャネルを供給できない場合は例外を送出します。明示的な `overrides` は意図的なアブレーション検証時にのみ渡してください。

## 関連パッケージ

- [`mailwoman`](https://www.npmjs.com/package/mailwoman) — フル機能 CLI および高レベル住所パーサー
- [`@mailwoman/mtf`](https://www.npmjs.com/package/@mailwoman/mtf) — `MailwomanTokenizer` が使用する Rust-to-WebAssembly サブワードトークナイザー
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — パイプラインコーディネーターおよび `AddressTree` デコーダー
- [Mailwoman ドキュメント](https://mailwoman.post)

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスで提供されています。商用ライセンスでは AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) を参照してください。
