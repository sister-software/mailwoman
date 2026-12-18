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

# @mailwoman/ban

Añade precisión de puntos de dirección a nivel de edificio en toda Francia a partir del registro oficial Base Adresse Nationale (BAN). Este paquete proporciona el lector de extractos SQLite para el geocodificador de Mailwoman y un SDK de ingesta en flujo que construye bases de datos nacionales a partir de volcados CSV abiertos del gobierno.

## Instalación

```sh
npm install @mailwoman/ban
```

Requiere Node.js `^24.22.3 || >=26.13.1`.

## Inicio rápido

```ts
import { BANRegionDatabaseProvider } from "@mailwoman/ban"
import { PathBuilder } from "path-ts"

const dataRoot = new PathBuilder("/path/to/mailwoman-data")
using provider = await BANRegionDatabaseProvider.create(dataRoot)

const { addressPoints } = provider.for("FR")
```

Llame a `BANRegionDatabaseProvider.create(dataRoot)` una sola vez al iniciar para que el proveedor verifique de forma asíncrona los extractos en disco y responda de forma síncrona a `provider.for(country)` durante la geocodificación.

## Cobertura y capacidades

- **Cobertura nacional francesa:** Cubre la Francia metropolitana (`FR`) y sus cinco departamentos de ultramar (`GP`, `MQ`, `GF`, `RE`, `YT`) a partir de ~26 millones de registros oficiales de la BAN.
- **Niveles de edificio y calle:** Abre `address-points-fr.db` para búsquedas exactas por número de portal y, opcionalmente, `street-centroids-fr.db` para consultas solo por calle.
- **Claves de calle acordes a la configuración regional:** Exporta `banExtractCountryFor`, `streetLocaleForBANCountry` y `supportedBANCountries` para mantener alineada la normalización entre la compilación y las consultas.
- **SDK de ingesta CSV:** `@mailwoman/ban/sdk/*` procesa en flujo línea por línea los volcados `adresses-<dept>.csv` y `.csv.gz` delimitados por punto y coma sin herramientas externas de bases de datos, conservando los nombres de `lieu-dit` y sellando la base de datos de salida en modo de solo lectura.

## Obtener archivos fuente de la BAN

Descargue los volcados CSV más recientes por departamento con la CLI [`mailwoman`](https://www.npmjs.com/package/mailwoman):

```sh
mailwoman corpus fetch ban
```

Las bases de datos compiladas se almacenan junto al nomenclátor de Mailwoman en `$MAILWOMAN_DATA_ROOT/db/ban/` y tienen prioridad sobre los extractos comunitarios de OpenStreetMap durante la resolución.

## Atribución de datos

Este paquete de npm distribuye únicamente código y no contiene datos de la BAN. Los datos de la BAN son publicados por el gobierno francés (`adresse.data.gouv.fr`) bajo la **Licence Ouverte / Open Licence 2.0 (Etalab)**, que permite la reutilización comercial y no comercial sin obligaciones de compartir igual. Muestre este crédito al presentar resultados resueltos a partir de una base de datos BAN:

> © les contributeurs de la Base Adresse Nationale (adresse.data.gouv.fr)

## Licencia

Con doble licencia bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartición de código fuente de AGPL — consulte [mailwoman.post/license](https://mailwoman.post/license).
