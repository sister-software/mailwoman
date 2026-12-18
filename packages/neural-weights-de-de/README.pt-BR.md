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

# @mailwoman/neural-weights-de-de

Camada de pesos somente de dados em alemão (`de-DE`) para o [Mailwoman](https://mailwoman.post). Ela habilita a análise de endereços da Alemanha com âncoras de códigos postais alemães, pares de tipos de lugar `Ortsteil` e `Gemeinde` e dados de preenchimento automático, enquanto compartilha `model.onnx` e `tokenizer.model` de `@mailwoman/neural-weights-en-us` por meio de `mailwoman.baseWeights`.

## Instalação

```sh
npm install mailwoman @mailwoman/neural-weights-en-us @mailwoman/neural-weights-de-de
```

## Uso

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "de-DE" })
const { tree } = await parser.parse("Neusser Str. 12, Nippes, 50733 Köln")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "Neusser Str. 12, Nippes, 50733 Köln" --locale de-DE
```

## O que este pacote inclui

- **Âncoras de códigos postais alemães:** `postcode-de.bin` para códigos postais alemães de cinco dígitos.
- **Índice alemão de pares de tipos de lugar:** `pair-index-de.bin`, fornecendo pares `Ortsteil` e `Gemeinde` do Who's On First para desambiguação de localidades dependentes.
- **Preenchimento automático e morfologia de logradouros:** `fst-de-de.bin` e `fst-street-morphology.bin`.
- **Léxicos de evidência compartilhados:** `anchor-lexicon-v1.json`, `country-surface-lexicon-v1.json`, `locality-surface-lexicon-v7.json` e `street-type-lexicon-v4.json`.
- **Metadados e proveniência:** `model-card.json`, `PROVENANCE.json` e `LICENSE.md`.

## Atribuição

Esta camada de pesos decodifica por meio do grafo do modelo `@mailwoman/neural-weights-en-us`. Esse grafo foi treinado com linhas de endereços derivadas do OpenStreetMap:

> © OpenStreetMap contributors. Dados licenciados sob a Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); veja https://www.openstreetmap.org/copyright.

O índice alemão de pares de tipos de lugar (`pair-index-de.bin`) usa dados de lugares do Who's On First (https://whosonfirst.org/docs/licenses/). `LICENSE.md` e `PROVENANCE.json` neste pacote listam as atribuições completas de fontes, e https://mailwoman.post/resources/osm/attribution explica a declaração de conformidade ODbL do Mailwoman.

## Licença

Com licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. A licença comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
