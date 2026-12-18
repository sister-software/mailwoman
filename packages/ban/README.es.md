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
