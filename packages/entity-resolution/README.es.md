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
