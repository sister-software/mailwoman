<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-1d40bc?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/neural-weights-en-gb

Capa de pesos solo de datos en inglés británico (`en-GB`) para [Mailwoman](https://mailwoman.post). Habilita el análisis de direcciones del Reino Unido con anclas de códigos postales británicos, pares de tipos de lugar para localidades dependientes y datos de autocompletado, mientras comparte `model.onnx` y `tokenizer.model` desde `@mailwoman/neural-weights-en-us` mediante `mailwoman.baseWeights`.

## Instalación

```sh
npm install mailwoman @mailwoman/neural-weights-en-us @mailwoman/neural-weights-en-gb
```

## Uso

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "en-GB" })
const { tree } = await parser.parse("10 Downing Street, Westminster, London SW1A 2AA")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "10 Downing Street, Westminster, London SW1A 2AA" --locale en-GB
```

## Qué incluye este paquete

- **Anclas de códigos postales del Reino Unido:** `postcode-gb.bin` y `postcode-prefix-gb-esw.bin` para códigos postales completos y distritos outward.
- **Índice de pares de tipos de lugar del Reino Unido:** `pair-index-gb.bin`, que aporta pares hijo-padre de barrios, distritos electorales (wards) y municipios (boroughs) (por ejemplo, `Didsbury` en `Manchester`).
- **Autocompletado y morfología vial:** `fst-en-gb.bin` y `fst-street-morphology.bin`.
- **Léxicos de evidencia compartidos:** `anchor-lexicon-v1.json`, `country-surface-lexicon-v1.json`, `locality-surface-lexicon-v7.json` y `street-type-lexicon-v4.json`.
- **Metadatos y procedencia:** `model-card.json`, `PROVENANCE.json` y `LICENSE.md`.

## Atribución

Esta capa de pesos decodifica a través del grafo del modelo `@mailwoman/neural-weights-en-us`. Ese grafo se entrenó con filas de direcciones derivadas de OpenStreetMap:

> © OpenStreetMap contributors. Data licensed under the Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); see https://www.openstreetmap.org/copyright.

El índice de pares de tipos de lugar del Reino Unido (`pair-index-gb.bin`) incluye pares de topónimos de Who's On First y nombres de wards de Londres del Office for National Statistics Postcode Directory:

> Data from Who's On First. License: https://whosonfirst.org/docs/licenses/. Contains Ordnance Survey data © Crown copyright and database right.
>
> Contains OS data © Crown copyright and database right 2026. Contains Royal Mail data © Royal Mail copyright and database right 2026. Source: Office for National Statistics licensed under the Open Government Licence v.3.0.

`LICENSE.md` y `PROVENANCE.json` en este paquete enumeran las atribuciones completas de las fuentes, y https://mailwoman.post/resources/osm/attribution explica la declaración de cumplimiento de ODbL de Mailwoman.

## Licencia

Doble licencia bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartir el código fuente de la AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
