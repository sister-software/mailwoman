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

# @mailwoman/nominatim

Ejecuta una API de geocodificación directa e inversa compatible con Nominatim sobre Mailwoman — sin PostgreSQL y sin importaciones de `osm2pgsql`.

Apunta cualquier cliente existente de Nominatim (`geopy`, Leaflet o código HTTP propio) a `@mailwoman/nominatim` y obtén geocodificación estructurada más anotaciones detalladas al estilo OpenCage listas para usar.

## Inicio rápido

Descarga el nomenclátor mundial de lugares una vez y luego inicia el servidor:

```sh
MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx mailwoman data pull places

MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx @mailwoman/nominatim serve --port 8080
```

Consúltalo desde cualquier cliente de Nominatim:

```python
from geopy.geocoders import Nominatim

geo = Nominatim(domain="localhost:8080", scheme="http")
geo.geocode("1600 Pennsylvania Ave NW, Washington DC", addressdetails=True)
geo.reverse((38.8977, -77.0365))
```

O instálalo en un proyecto de Node.js:

```sh
npm install @mailwoman/nominatim @mailwoman/api-kit
```

## Endpoints

| Endpoint        | Comportamiento                                                       | Estado     |
| --------------- | -------------------------------------------------------------------- | ---------- |
| `/`             | Página de inicio HTML con índice de endpoints y consultas de ejemplo | disponible |
| `/search`       | Geocodificación directa estructurada y de texto libre con `q`        | disponible |
| `/reverse`      | Geocodificación inversa punto-en-polígono con `lat`/`lon`            | disponible |
| `/status`       | Comprobación de estado y fechas de compilación de las bases de datos | disponible |
| `/openapi.json` | Documento OpenAPI 3.1 en vivo                                        | disponible |
| `/lookup`       | Resolución de identificadores de lugar conocidos                     | planeado   |

`addressdetails=1` resuelve hasta `house_number` y `road` cuando están presentes. ¿Necesitas autocompletado al escribir? Combina este paquete con [`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon).

## Integración en tu propio servidor

`@mailwoman/nominatim` es independiente del motor y expone una aplicación Hono basada en el estándar web `fetch`:

```ts
import { serveNode } from "@mailwoman/api-kit"
import { createNominatimApp, type NominatimEngine } from "@mailwoman/nominatim"

const engine: NominatimEngine = {/* search, reverse, lookup, status — backed by your Mailwoman pipeline */}

const app = createNominatimApp(engine)
serveNode({ fetch: app.fetch, port: 8080, hostname: "0.0.0.0" })
```

El CORS permisivo (`Access-Control-Allow-Origin: *`) está activado de forma predeterminada para clientes en navegador. Pasa `--no-cors` (o `createNominatimApp(engine, { cors: false })`) detrás de un proxy inverso que gestione las cabeceras CORS.

## Anotaciones enriquecidas y frescura de datos

- **`annotations` al estilo OpenCage:** Incluye DMS, MGRS, geohash, Maidenhead, coordenadas Mercator, horarios solares, dirección de la qibla, bandera, código de llamada y moneda, además de zona horaria IANA, UN/LOCODE y códigos EU NUTS cuando sus paquetes están instalados.
- **Procedencia integrada en `/status`:** Informa `data_updated` a partir del `layer_manifest` sellado de cada base de datos junto con un inventario nativo `mailwoman.artifacts` para que siempre conozcas las fechas exactas de compilación.
- **Procedencia de coordenadas y atribución OSM:** Los resultados de puntos de dirección incluyen `mailwoman.coordinate_source`. Cuando un operador adjunta capas locales de OpenStreetMap bajo `$MAILWOMAN_DATA_ROOT/db/osm/`, los resultados afectados añaden automáticamente el crédito ODbL en `licence`. Los despliegues sin capas OSM nunca emiten datos ni créditos de OSM. Consulta la [referencia de interfaces HTTP](https://mailwoman.post/reference/http).

## Licencia

Con doble licencia bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartición de código fuente de AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
