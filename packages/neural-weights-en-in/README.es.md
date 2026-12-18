<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-active.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/neural-weights-en-in

Capa de pesos solo de datos en inglés de la India (`en-IN`) para [Mailwoman](https://mailwoman.post). Habilita el análisis de direcciones de la India con pares de tipos de lugar de zona a ciudad (incluidas las formas inglesas históricas y renombradas de ciudades como `Bangalore` y `Bengaluru`), mientras comparte `model.onnx` y `tokenizer.model` desde `@mailwoman/neural-weights-en-us` mediante `mailwoman.baseWeights`.

## Instalación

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

## Qué incluye este paquete

- **Índice de pares de tipos de lugar de la India:** `pair-index-in.bin`, que indexa pares activos zona-ciudad de Who's On First y variantes inglesas de ciudades renombradas para que las sublocalidades se resuelvan por separado de su ciudad principal.
- **Morfología vial:** `fst-street-morphology.bin` para el análisis de tipos de vía.
- **Léxicos de evidencia compartidos:** `anchor-lexicon-v1.json`, `country-surface-lexicon-v1.json`, `locality-surface-lexicon-v7.json` y `street-type-lexicon-v4.json`.
- **Metadatos y procedencia:** `model-card.json`, `PROVENANCE.json` y `LICENSE.md`.

## Atribución

Esta capa de pesos decodifica a través del grafo del modelo `@mailwoman/neural-weights-en-us`. Ese grafo se entrenó con filas de direcciones derivadas de OpenStreetMap:

> © OpenStreetMap contributors. Data licensed under the Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); see https://www.openstreetmap.org/copyright.

El índice de pares de tipos de lugar de la India (`pair-index-in.bin`) utiliza datos de lugares de Who's On First (https://whosonfirst.org/docs/licenses/). `LICENSE.md` y `PROVENANCE.json` en este paquete enumeran las atribuciones completas de las fuentes, y https://mailwoman.post/resources/osm/attribution explica la declaración de cumplimiento de ODbL de Mailwoman.

## Licencia

Doble licencia bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartir el código fuente de la AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
