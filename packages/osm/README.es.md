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

# @mailwoman/osm

Construya y consulte localmente bases de datos por país de puntos de dirección de OpenStreetMap a nivel de edificio a partir de extractos `.osm.pbf` de Geofabrik. Este paquete contiene únicamente código y no distribuye ningún byte de datos de OpenStreetMap.

## Instalación

```sh
npm install mailwoman @mailwoman/osm
```

Requiere Node.js `^24.22.3 || >=26.13.1`. Compilar bases de datos a partir de extractos `.osm.pbf` también requiere GDAL (`ogr2ogr`) en su `PATH`.

## Inicio rápido

Construya y active una base de datos local por país mediante la CLI [`mailwoman`](https://www.npmjs.com/package/mailwoman):

```sh
# Preview the Geofabrik extract, country outline, and output paths without writing
mailwoman data build osm-address-points --countries NZ --dry-run

# Download, build, validate, and activate the extract for New Zealand
mailwoman data build osm-address-points --countries NZ --activate

# Extract one country clipped from a regional Geofabrik file
mailwoman data build osm-address-points --countries DE --region europe/dach --activate
```

Abra extractos compilados localmente desde código con `OSMRegionDatabaseProvider`:

```ts
import { OSMRegionDatabaseProvider } from "@mailwoman/osm"
import { PathBuilder } from "path-ts"

const dataRoot = new PathBuilder("/path/to/mailwoman-data")
using provider = await OSMRegionDatabaseProvider.create(dataRoot)

const { addressPoints } = provider.for("NZ")
```

## Capacidades

- **Extracción orientada a puntos de dirección:** Escribe coordenadas exactas de nodos `addr:housenumber` y centroides de polígonos de edificios, sin sintetizar nunca rangos de numeración a partir de puntos dispersos.
- **Caché LRU acotada de descriptores:** `OSMRegionDatabaseProvider` mantiene en caché hasta 16 descriptores de país abiertos (`maxOpenFiles`) con una caché de páginas SQLite de 8 MiB por archivo (`cacheSizeKiB`) y cierra de forma síncrona los descriptores desalojados.
- **Normalización de calles adaptada a la configuración regional:** Admite normalización de nombres de calles sensible al idioma en `AU`, `CA`, `DE`, `FR`, `GB`, `ID`, `NL`, `NZ`, `PK`, `PL` y `VN` (`streetLocaleForOSMCountry`, `supportedOSMCountries`).
- **Recorte por frontera nacional:** Recorta los extractos regionales de Geofabrik a los límites ADM0 para evitar que localidades fronterizas de países vecinos se filtren en la base de datos de un país.
- **Comprobaciones de políticas de licencias:** Pase una función de retorno `admit` a `OSMRegionDatabaseProvider.create` o defina `MAILWOMAN_DATA_POLICY=no-share-alike` para rechazar bases de datos share-alike al inicio.

## Frontera ODbL y atribución de OpenStreetMap

Los datos de OpenStreetMap se publican bajo la [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/) (ODbL).

- **Paquete npm de solo código:** Este paquete no contiene extractos, bases de datos ni datos de prueba de OpenStreetMap. Conforme a la sección 2.3(a) de la ODbL, el software utilizado para crear o leer una base de datos permanece bajo la licencia de código de Mailwoman.
- **Bases de datos derivadas locales:** Cada base de datos compilada es una Base de Datos Derivada de OpenStreetMap creada en su máquina a partir de un extracto de Geofabrik descargado por usted. Mailwoman no publica bases de datos precompiladas de OpenStreetMap, y el nomenclátor principal de Mailwoman no contiene datos de OpenStreetMap.
- **Obligaciones de atribución y compartir igual:** Cuando utilice públicamente una base de datos compilada de OpenStreetMap o un servicio público de geocodificación respaldado por ella, incluya el crédito `© OpenStreetMap contributors` con un enlace a [openstreetmap.org/copyright](https://www.openstreetmap.org/copyright) y cumpla las secciones 4.4 y 4.6 de la ODbL. Cada base de datos compilada registra `ODbL-1.0`, su URL de origen y su resumen SHA-256 en `layer_manifest`. Consulte la [guía de atribución de OpenStreetMap](https://mailwoman.post/resources/osm/attribution) para más detalles.

## Licencia

Con licencia dual bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartir el código fuente de AGPL — consulte [mailwoman.post/license](https://mailwoman.post/license).
