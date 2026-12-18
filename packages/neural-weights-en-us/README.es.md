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

# @mailwoman/neural-weights-en-us

Pesos base del analizador neuronal de direcciones para [Mailwoman](https://mailwoman.post). Este paquete de solo datos incluye el modelo ONNX multilocal compartido, el tokenizador SentencePiece, los artefactos de códigos postales y pares de tipos de lugar de Estados Unidos, y léxicos de evidencia para inglés estadounidense (`en-US`) y configuraciones regionales en escritura latina. `@mailwoman/neural` lo carga automáticamente en tiempo de ejecución.

## Instalación

`mailwoman` instala `@mailwoman/neural-weights-en-us` de forma predeterminada. Instala ambos directamente al añadir Mailwoman a un proyecto:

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

## Qué incluye este paquete

- **Modelo base y tokenizador:** `model.onnx` (etiquetador de secuencias ONNX cuantizado) y `tokenizer.model` (vocabulario unigrama de SentencePiece), compartidos por todas las capas de pesos de configuraciones regionales en escritura latina.
- **Transiciones de inferencia y calibración:** `crf-transitions.json`, `semi-crf-transitions.json`, `grammar-families.json`, `calibration.json` y `calibration-per-locale.json`.
- **Artefactos de recuperación y autocompletado para EE. UU.:** `postcode-us.bin`, `postcode-prefix-us.bin`, `pair-index-us.bin`, `fst-en-us.bin` y `fst-street-morphology.bin`.
- **Léxicos de evidencia compartidos:** `anchor-lexicon-v1.json`, `country-surface-lexicon-v1.json`, `locality-surface-lexicon-v7.json` y `street-type-lexicon-v4.json`.
- **Metadatos y procedencia:** `model-card.json`, `PROVENANCE.json` y `LICENSE.md`.

## Atribución

Este modelo se entrenó con filas de direcciones derivadas de OpenStreetMap junto con fuentes gubernamentales públicas y nomenclátores abiertos:

> © OpenStreetMap contributors. Data licensed under the Open Database License (ODbL) 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); see https://www.openstreetmap.org/copyright.

`LICENSE.md` enumera cada fuente cuyas filas llegaron al entrenador junto con su atribución requerida, y `PROVENANCE.json` registra las fuentes efectivas de entrenamiento con sus recuentos de filas. Los extractos de entrenamiento de OpenStreetMap se publican por separado bajo ODbL 1.0 en https://huggingface.co/datasets/sister-software/mailwoman-osm-training-extract. Consulta https://mailwoman.post/resources/osm/attribution para ver la declaración de cumplimiento de ODbL de Mailwoman.

## Licencia

Con licencia dual bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartición de código fuente de la AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
