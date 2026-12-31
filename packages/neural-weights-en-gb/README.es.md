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
