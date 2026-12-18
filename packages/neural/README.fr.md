<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-1d40bc?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/neural

Le moteur d'exécution du classifieur neuronal d'adresses pour [Mailwoman](https://mailwoman.post). Il associe l'encodage byte-stem ou par sous-mots, les canaux de caractéristiques souples et le décodage Viterbi ou semi-Markov à une extension N-API Rust précompilée (`neural-infer-node`) et à une solution de repli Rust `wasm32-simd128` embarquée pour Node, les navigateurs et Cloudflare Workers, ainsi qu'à la prise en charge optionnelle de `onnxruntime-node` pour les anciens modèles caractères, fp32 et non-CPU.

## Installation

```sh
npm install @mailwoman/neural @mailwoman/neural-weights-en-us
```

`onnxruntime-node` est optionnel. Les poids byte-stem par défaut s'exécutent via l'extension N-API Rust fournie (avec repli automatique sur WebAssembly SIMD). N'installez `onnxruntime-node` que si vous chargez d'anciens poids au niveau caractère (`@mailwoman/neural-weights-cjk`, `ja-jp`, `zh-cn`), des points de contrôle fp32 non quantifiés ou des fournisseurs d'exécution hors CPU.

## Démarrage rapide

Chargez un paquet de poids installé et analysez une adresse en un `AddressTree` structuré :

```ts
import { NeuralAddressClassifier } from "@mailwoman/neural"

const classifier = await NeuralAddressClassifier.loadFromWeights({ locale: "en-US" })
const tree = await classifier.parse("1600 Amphitheatre Parkway, Mountain View, CA 94043")

console.log(tree.roots)
```

Pour des chemins d'artefacts explicites avec validation stricte des canaux de la fiche modèle, utilisez `createScorer` :

```ts
import { createScorer } from "@mailwoman/neural"

const classifier = await createScorer({
	modelPath: "/path/to/model.onnx",
	tokenizerPath: "/path/to/tokenizer.model",
	modelCardPath: "/path/to/model-card.json",
})

const tree = await classifier.parse("10 Downing Street, London SW1A 2AA")
```

## Environnements d'exécution

- **Node.js (`@mailwoman/neural/native/runner`, `@mailwoman/neural/onnx-runner`) :** Exécute par défaut les modèles byte-stem via l'extension N-API Rust embarquée `neural-infer-node` (avec repli automatique sur WebAssembly SIMD), ou via `onnxruntime-node` en option pour les anciens graphes caractères, fp32 et non-CPU.
- **Navigateurs et Cloudflare Workers (`@mailwoman/neural/web/wasm-runner`, `@mailwoman/neural/wasm/source`) :** Exécute des poids int8 empaquetés `MWN1` dans `neural-infer-simd.wasm` avec repli scalaire automatique (`neural-infer.wasm`). Sous Cloudflare Workers (`workerd`), `@mailwoman/neural/wasm/source` pointe vers un import `.wasm` statique.

## Exports publics

| Chemin d'import                            | Exports clés                                                                                                                                                                                         |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@mailwoman/neural`                        | `NeuralAddressClassifier`, `ScriptRoutedClassifier`, `createScorer`, `MailwomanTokenizer`, `resolveWeights`, `viterbi`, `softmax`, `buildBIOTransitionMask`, `AnchorInference`, `GazetteerInference` |
| `@mailwoman/neural/onnx-runner`            | `ONNXRunner`                                                                                                                                                                                         |
| `@mailwoman/neural/native/runner`          | `NativeNeuralRunner`                                                                                                                                                                                 |
| `@mailwoman/neural/web/wasm-runner`        | `WebNeuralWASMRunner`                                                                                                                                                                                |
| `@mailwoman/neural/mwn1/format`            | `packMWN1`, `isMWN1Bytes`                                                                                                                                                                            |
| `@mailwoman/neural/latn/packed-string-map` | `PackedStringMap` (table de chaînes binaire `PSM1` sans copie)                                                                                                                                       |
| `@mailwoman/neural/wasm/source`            | Chargeur `.wasm` spécifique au moteur (`node`, navigateur et `workerd`)                                                                                                                              |

## Contrôle des canaux de la fiche modèle

`createScorer` lit le bloc `requires` de `model-card.json` et lève une erreur si un canal de caractéristiques requis ne peut pas être alimenté. Ne fournissez des `overrides` explicites que pour des ablations intentionnelles.

## Voir aussi

- [`mailwoman`](https://www.npmjs.com/package/mailwoman) — CLI complète et analyseur d'adresses de haut niveau
- [`@mailwoman/mtf`](https://www.npmjs.com/package/@mailwoman/mtf) — segmenteur de sous-mots Rust vers WebAssembly utilisé par `MailwomanTokenizer`
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — coordinateur de pipeline et décodeur `AddressTree`
- [Documentation Mailwoman](https://mailwoman.post)

## Licence

Double licence `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage du code source de l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
