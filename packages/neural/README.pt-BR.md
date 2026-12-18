<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-active.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/neural

O runtime do classificador neural de endereços para o [Mailwoman](https://mailwoman.post). Ele combina codificação byte-stem ou de subpalavras, canais de atributos suaves e decodificação Viterbi ou semi-Markov com um addon N-API Rust pré-compilado (`neural-infer-node`) e um fallback Rust `wasm32-simd128` incorporado para Node, navegadores e Cloudflare Workers, além de suporte opcional a `onnxruntime-node` para modelos legados em nível de caractere, fp32 e não-CPU.

## Instalação

```sh
npm install @mailwoman/neural @mailwoman/neural-weights-en-us
```

`onnxruntime-node` é opcional. Os pesos byte-stem padrão rodam no addon N-API Rust integrado (com fallback automático para WebAssembly SIMD). Instale `onnxruntime-node` somente se você carregar pesos legados em nível de caractere (`@mailwoman/neural-weights-cjk`, `ja-jp`, `zh-cn`), checkpoints fp32 não quantizados ou provedores de execução fora da CPU.

## Início rápido

Carregue um pacote de pesos instalado e analise um endereço em uma `AddressTree` estruturada:

```ts
import { NeuralAddressClassifier } from "@mailwoman/neural"

const classifier = await NeuralAddressClassifier.loadFromWeights({ locale: "en-US" })
const tree = await classifier.parse("1600 Amphitheatre Parkway, Mountain View, CA 94043")

console.log(tree.roots)
```

Para caminhos explícitos de artefatos com validação estrita de canais do model card, use `createScorer`:

```ts
import { createScorer } from "@mailwoman/neural"

const classifier = await createScorer({
	modelPath: "/path/to/model.onnx",
	tokenizerPath: "/path/to/tokenizer.model",
	modelCardPath: "/path/to/model-card.json",
})

const tree = await classifier.parse("10 Downing Street, London SW1A 2AA")
```

## Runtimes

- **Node.js (`@mailwoman/neural/native/runner`, `@mailwoman/neural/onnx-runner`):** Executa modelos byte-stem por padrão através do addon N-API Rust integrado `neural-infer-node` (com fallback automático para WebAssembly SIMD), ou através do `onnxruntime-node` opcional para grafos legados de caractere, fp32 e não-CPU.
- **Navegadores e Cloudflare Workers (`@mailwoman/neural/web/wasm-runner`, `@mailwoman/neural/wasm/source`):** Executa pesos int8 empacotados `MWN1` em `neural-infer-simd.wasm` com fallback escalar automático (`neural-infer.wasm`). No Cloudflare Workers (`workerd`), `@mailwoman/neural/wasm/source` resolve para uma importação estática `.wasm`.

## Exportações públicas

| Caminho de importação                      | Exportações principais                                                                                                                                                                               |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@mailwoman/neural`                        | `NeuralAddressClassifier`, `ScriptRoutedClassifier`, `createScorer`, `MailwomanTokenizer`, `resolveWeights`, `viterbi`, `softmax`, `buildBIOTransitionMask`, `AnchorInference`, `GazetteerInference` |
| `@mailwoman/neural/onnx-runner`            | `ONNXRunner`                                                                                                                                                                                         |
| `@mailwoman/neural/native/runner`          | `NativeNeuralRunner`                                                                                                                                                                                 |
| `@mailwoman/neural/web/wasm-runner`        | `WebNeuralWASMRunner`                                                                                                                                                                                |
| `@mailwoman/neural/mwn1/format`            | `packMWN1`, `isMWN1Bytes`                                                                                                                                                                            |
| `@mailwoman/neural/latn/packed-string-map` | `PackedStringMap` (tabela binária de strings `PSM1` zero-copy)                                                                                                                                       |
| `@mailwoman/neural/wasm/source`            | Carregador `.wasm` específico do runtime (`node`, navegador e `workerd`)                                                                                                                             |

## Imposição de canais do model card

`createScorer` lê o bloco `requires` de `model-card.json` e lança um erro se um canal de atributos obrigatório não puder ser alimentado. Passe `overrides` explícitos apenas para ablações intencionais.

## Relacionados

- [`mailwoman`](https://www.npmjs.com/package/mailwoman) — CLI completa e analisador de endereços de alto nível
- [`@mailwoman/mtf`](https://www.npmjs.com/package/@mailwoman/mtf) — tokenizador de subpalavras de Rust para WebAssembly usado pelo `MailwomanTokenizer`
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — coordenador de pipeline e decodificador de `AddressTree`
- [Documentação do Mailwoman](https://mailwoman.post)

## Licença

Licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. O licenciamento comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
