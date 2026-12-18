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

# @mailwoman/neural-weights-it-it

Camada de pesos somente de dados em italiano (`it-IT`) para o [Mailwoman](https://mailwoman.post). Ela habilita a análise de endereços da Itália com âncoras de códigos postais italianos, pares de tipos de lugar e dados de preenchimento automático, enquanto compartilha `model.onnx` e `tokenizer.model` de `@mailwoman/neural-weights-en-us` via `mailwoman.baseWeights`.

## Instalação

```sh
npm install mailwoman @mailwoman/neural-weights-en-us @mailwoman/neural-weights-it-it
```

## Uso

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "it-IT" })
const { tree } = await parser.parse("Via del Corso 18, 00186 Roma")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "Via del Corso 18, 00186 Roma" --locale it-IT
```

## O que este pacote inclui

- **Âncoras de códigos postais italianos:** `postcode-it.bin` para códigos postais italianos de cinco dígitos.
- **Índice de pares de tipos de lugar italianos:** `pair-index-it.bin` para desambiguação de localidades dependentes.
- **Preenchimento automático e morfologia de ruas:** `fst-it-it.bin` e `fst-street-morphology.bin`.
- **Léxicos de evidências compartilhados:** `anchor-lexicon-v1.json`, `country-surface-lexicon-v1.json`, `locality-surface-lexicon-v7.json` e `street-type-lexicon-v4.json`.
- **Metadados e proveniência:** `model-card.json`, `PROVENANCE.json` e `LICENSE.md`.

## Atribuição

Esta camada de pesos decodifica por meio do grafo do modelo `@mailwoman/neural-weights-en-us`. Esse grafo foi treinado com linhas de endereços derivadas do OpenStreetMap:

> © OpenStreetMap contributors. Data licensed under the Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); see https://www.openstreetmap.org/copyright.

`LICENSE.md` e `PROVENANCE.json` neste pacote repetem as atribuições exigidas pelo modelo base, e https://mailwoman.post/resources/osm/attribution explica a declaração de conformidade ODbL do Mailwoman.

## Licença

Licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. O licenciamento comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
