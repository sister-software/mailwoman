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

# @mailwoman/neural-weights-en-in

Sobreposição de pesos somente de dados em inglês indiano (`en-IN`) para o [Mailwoman](https://mailwoman.post). Habilita a análise de endereços indianos com pares de tipos de lugar de área para cidade (incluindo formas inglesas históricas e renomeadas de cidades como `Bangalore` e `Bengaluru`), enquanto compartilha `model.onnx` e `tokenizer.model` de `@mailwoman/neural-weights-en-us` por meio de `mailwoman.baseWeights`.

## Instalação

```sh
npm install mailwoman @mailwoman/neural-weights-en-us @mailwoman/neural-weights-en-in
```

## Uso

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "en-IN" })
const { tree } = await parser.parse("12 MG Road, Indiranagar, Bengaluru, Karnataka 560038")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "12 MG Road, Indiranagar, Bengaluru, Karnataka 560038" --locale en-IN
```

## O que este pacote inclui

- **Índice de pares de tipos de lugar da Índia:** `pair-index-in.bin`, indexando pares ativos de área para cidade do Who's On First e variantes inglesas de cidades renomeadas para que sublocalidades sejam resolvidas separadamente de sua cidade principal.
- **Morfologia de logradouros:** `fst-street-morphology.bin` para análise de tipos de logradouro.
- **Léxicos de evidência compartilhados:** `anchor-lexicon-v1.json`, `country-surface-lexicon-v1.json`, `locality-surface-lexicon-v7.json` e `street-type-lexicon-v4.json`.
- **Metadados e proveniência:** `model-card.json`, `PROVENANCE.json` e `LICENSE.md`.

## Atribuição

Esta sobreposição de pesos decodifica através do grafo de modelo `@mailwoman/neural-weights-en-us`. Esse grafo foi treinado com linhas de endereços derivadas do OpenStreetMap:

> © OpenStreetMap contributors. Data licensed under the Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); see https://www.openstreetmap.org/copyright.

O índice de pares de tipos de lugar da Índia (`pair-index-in.bin`) usa dados de lugares do Who's On First (https://whosonfirst.org/docs/licenses/). `LICENSE.md` e `PROVENANCE.json` neste pacote listam as atribuições completas das fontes, e https://mailwoman.post/resources/osm/attribution explica a declaração de conformidade ODbL do Mailwoman.

## Licença

Licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. O licenciamento comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
