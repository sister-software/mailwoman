<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-1d40bc?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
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
