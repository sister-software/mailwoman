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

# @mailwoman/entity-resolution

Deduplique y vincule conjuntos de datos heterogéneos de contactos y organizaciones utilizando coordenadas resueltas e identificadores estructurados. Ingiera filas tabulares, ejecute el pipeline completo de bloqueo, puntuación y agrupamiento con un puntuador calibrado y exporte entidades canónicas a GeoJSON o mapas interactivos.

## Instalación

```sh
npm install @mailwoman/entity-resolution
```

## Inicio rápido

```ts
import { ingestRows, resolveEntities, toGeoJSON } from "@mailwoman/entity-resolution"

const records = await ingestRows(
	rows,
	{ organization: "Provider Name", address: ["Street Address", "City", "State", "ZIP"] },
	{ geocodeAddress }
)

const { entities, candidatePairs, droppedBlocks } = resolveEntities(records)
const featureCollection = toGeoJSON(entities)
```

Pase `geocodeAddress` a `ingestRows()` para adjuntar las coordenadas antes de ejecutar el bloqueo. `resolveEntities()` se ejecuta de forma síncrona y omite las entidades sin geocodificar al exportar con `toGeoJSON()`.

## Valores predeterminados del pipeline

- **Bloqueo geográfico primero** — celdas de cuadrícula espacial ampliadas con vecinos, combinadas con claves canónicas de dirección, teléfono y correo electrónico.
- **Puntuación calibrada** — incluye activado de forma predeterminada un modelo preentrenado de árboles potenciados por gradiente (`DEDUP_GBT_MODEL`) en su umbral logit recomendado (`DEDUP_GBT_META.recommendedThreshold`), junto con Fellegi-Sunter EM sin etiquetas y ponderación por frecuencia de términos.
- **Clústeres y exportación** — agrupamiento de enlace simple o enlace promedio, `reconcile()` entre conjuntos de datos, `toGeoJSON()` y HTML independiente de MapLibre mediante `toMapHTML()`.

## Uso desde CLI

Ejecute la resolución de entidades desde la CLI de [`mailwoman`](https://www.npmjs.com/package/mailwoman):

```sh
mailwoman registry run --sources config.json --out entities.geojson
mailwoman registry run --sources source-a.json --reconcile source-b.json
```

Consulte la [guía de emparejamiento de registros](https://mailwoman.post/guides/match-records), [`@mailwoman/match`](https://www.npmjs.com/package/@mailwoman/match), [`@mailwoman/record`](https://www.npmjs.com/package/@mailwoman/record) y [`@mailwoman/address-id`](https://www.npmjs.com/package/@mailwoman/address-id) para obtener bloques de construcción de más bajo nivel.

## Licencia

Con doble licencia bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartición de código fuente de AGPL — consulte [mailwoman.post/license](https://mailwoman.post/license).
