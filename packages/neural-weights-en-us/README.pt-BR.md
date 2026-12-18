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

# @mailwoman/neural-weights-en-us

Pesos base do analisador neural de endereços para [Mailwoman](https://mailwoman.post). Este pacote somente de dados inclui o modelo ONNX multilocale compartilhado, o tokenizador SentencePiece, artefatos de códigos postais e pares de tipos de local dos EUA e léxicos de evidência para inglês americano (`en-US`) e locales de escrita latina. O `@mailwoman/neural` o carrega automaticamente em tempo de execução.

## Instalação

O `mailwoman` instala `@mailwoman/neural-weights-en-us` por padrão. Instale ambos diretamente ao adicionar o Mailwoman a um projeto:

```sh
npm install mailwoman @mailwoman/neural-weights-en-us
```

## Uso

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "en-US" })
const { tree } = await parser.parse("1600 Amphitheatre Parkway, Mountain View, CA 94043")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "1600 Amphitheatre Parkway, Mountain View, CA 94043" --locale en-US
```

## O que este pacote inclui

- **Modelo base e tokenizador:** `model.onnx` (rotulador de sequências ONNX quantizado) e `tokenizer.model` (vocabulário unigrama SentencePiece), compartilhados por todas as camadas de pesos de locales de escrita latina.
- **Transições de inferência e calibração:** `crf-transitions.json`, `semi-crf-transitions.json`, `grammar-families.json`, `calibration.json` e `calibration-per-locale.json`.
- **Artefatos de recuperação e preenchimento automático dos EUA:** `postcode-us.bin`, `postcode-prefix-us.bin`, `pair-index-us.bin`, `fst-en-us.bin` e `fst-street-morphology.bin`.
- **Léxicos de evidência compartilhados:** `anchor-lexicon-v1.json`, `country-surface-lexicon-v1.json`, `locality-surface-lexicon-v7.json` e `street-type-lexicon-v4.json`.
- **Metadados e proveniência:** `model-card.json`, `PROVENANCE.json` e `LICENSE.md`.

## Atribuição

Este modelo foi treinado em linhas de endereços derivadas do OpenStreetMap juntamente com fontes governamentais públicas e gazetteers abertos:

> © OpenStreetMap contributors. Data licensed under the Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); see https://www.openstreetmap.org/copyright.

`LICENSE.md` lista todas as fontes cujas linhas chegaram ao treinador e sua atribuição exigida, e `PROVENANCE.json` registra as fontes efetivas de treinamento com suas contagens de linhas. Os extratos de treinamento do OpenStreetMap são publicados separadamente sob ODbL 1.0 em https://huggingface.co/datasets/sister-software/mailwoman-osm-training-extract. Veja https://mailwoman.post/resources/osm/attribution para a declaração de conformidade ODbL do Mailwoman.

## Licença

Licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. O licenciamento comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
