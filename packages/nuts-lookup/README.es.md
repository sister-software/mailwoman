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

# @mailwoman/nuts-lookup

Resuelve cualquier latitud y longitud de la Unión Europea a su jerarquía de regiones estadísticas NUTS de Eurostat (niveles 1, 2 y 3) sin conexión y en milisegundos. Ejecuta consultas de punto en polígono sobre una base de datos local `node:sqlite` y se conecta directamente con [`@mailwoman/annotations`](https://www.npmjs.com/package/@mailwoman/annotations).

## Instalación

```sh
npm install @mailwoman/nuts-lookup
```

## Inicio rápido

Genere una base de datos SQLite de búsqueda a partir de un archivo GeoJSON NUTS de [Eurostat GISCO](https://ec.europa.eu/eurostat/web/gisco) y realice consultas desde la CLI o Node:

```sh
npx @mailwoman/nuts-lookup build --geojson NUTS_RG_03M_2021_4326.geojson --out nuts.db
npx @mailwoman/nuts-lookup --db nuts.db -- 52.52 13.405
# {"nuts":{"level1":"DE3","level2":"DE30","level3":"DE300"}}
```

```ts
import { NUTSLookup, makeNUTSAnnotator } from "@mailwoman/nuts-lookup"

using lookup = new NUTSLookup({ databasePath: "nuts.db" })
lookup.explore(52.52, 13.405)
// { level1: "DE3", level2: "DE30", level3: "DE300" }

const annotator = makeNUTSAnnotator(lookup)
```

Como los códigos NUTS se anidan por prefijo (`DE3` → `DE30` → `DE300`), `explore()` localiza el polígono contenedor más profundo y deduce automáticamente sus niveles superiores. Las coordenadas fuera de la cobertura NUTS de la UE devuelven `null`.

## Atribución de datos

Generado a partir de archivos de límites NUTS de Eurostat GISCO (© EuroGeographics para los límites administrativos). Este paquete no distribuye datos de límites. Genere la base de datos a partir de la descarga GeoJSON de Eurostat.

## Licencia

Licencia dual bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartir el código fuente de la AGPL — consulte [mailwoman.post/license](https://mailwoman.post/license).
