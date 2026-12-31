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

# @mailwoman/neural-weights-en-nz

Sobreposição de pesos somente de dados em inglês neozelandês (`en-NZ`) para o [Mailwoman](https://mailwoman.post). Habilita a análise de endereços da Nova Zelândia com pares de tipos de lugar de subúrbio para cidade (incluindo nomes repetidos de subúrbio e cidade como `Mangawhai, Mangawhai`), enquanto compartilha `model.onnx` e `tokenizer.model` de `@mailwoman/neural-weights-en-us` por meio de `mailwoman.baseWeights`.

## Instalação

```sh
npm install mailwoman @mailwoman/neural-weights-en-us @mailwoman/neural-weights-en-nz
```

## Uso

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "en-NZ" })
const { tree } = await parser.parse("12 Steyne Avenue, Plimmerton, Porirua 5026")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "12 Steyne Avenue, Plimmerton, Porirua 5026" --locale en-NZ
```

## O que este pacote inclui

- **Índice de pares de tipos de lugar da Nova Zelândia:** `pair-index-nz.bin`, fornecendo pares de subúrbio para cidade para desambiguação de localidades dependentes.
- **Morfologia de logradouros:** `fst-street-morphology.bin` para análise de tipos de logradouro.
- **Léxicos de evidência compartilhados:** `anchor-lexicon-v1.json`, `country-surface-lexicon-v1.json`, `locality-surface-lexicon-v7.json` e `street-type-lexicon-v4.json`.
- **Metadados e proveniência:** `model-card.json`, `PROVENANCE.json` e `LICENSE.md`.

## Atribuição

Esta sobreposição de pesos decodifica através do grafo de modelo `@mailwoman/neural-weights-en-us`. Esse grafo foi treinado com linhas de endereços derivadas do OpenStreetMap:

> © OpenStreetMap contributors. Data licensed under the Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); see https://www.openstreetmap.org/copyright.

O índice de pares de tipos de lugar da Nova Zelândia (`pair-index-nz.bin`) é construído a partir de dados do OpenAddresses New Zealand derivados da LINZ. `LICENSE.md` e `PROVENANCE.json` neste pacote listam as atribuições completas das fontes, e https://mailwoman.post/resources/osm/attribution explica a declaração de conformidade ODbL do Mailwoman.

## Licença

Licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. O licenciamento comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
