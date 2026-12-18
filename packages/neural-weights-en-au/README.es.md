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

# @mailwoman/neural-weights-en-au

Superposición de pesos solo de datos para inglés de Australia (`en-AU`) destinada a [Mailwoman](https://mailwoman.post). Habilita el enrutamiento regional para Australia y la desambiguación con alcance de país (por ejemplo, resolver `WA` como Western Australia en lugar de Washington) mientras comparte `model.onnx` y `tokenizer.model` de `@mailwoman/neural-weights-en-us` mediante `mailwoman.baseWeights`.

## Instalación

```sh
npm install mailwoman @mailwoman/neural-weights-en-us @mailwoman/neural-weights-en-au
```

## Uso

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "en-AU" })
const { tree } = await parser.parse("42 St Georges Terrace, Perth WA 6000")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "42 St Georges Terrace, Perth WA 6000" --locale en-AU
```

## Contenido de este paquete

- **Léxicos de evidencia compartidos:** `anchor-lexicon-v1.json`, `country-surface-lexicon-v1.json`, `locality-surface-lexicon-v7.json` y `street-type-lexicon-v4.json`, acordes con los canales que espera el modelo base.
- **Morfología de vías:** `fst-street-morphology.bin` para el análisis de tipos de vía.
- **Metadatos y procedencia:** `model-card.json`, `PROVENANCE.json` y `LICENSE.md`.

## Atribución

Esta superposición de pesos decodifica a través del grafo del modelo `@mailwoman/neural-weights-en-us`. Ese grafo fue entrenado con registros de direcciones derivados de OpenStreetMap:

> © OpenStreetMap contributors. Datos con licencia Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); consulta https://www.openstreetmap.org/copyright.

`LICENSE.md` y `PROVENANCE.json` en este paquete repiten las atribuciones requeridas del modelo base, y https://mailwoman.post/resources/osm/attribution explica la declaración de cumplimiento de ODbL de Mailwoman.

## Licencia

Con doble licencia bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartición de código fuente de la AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
