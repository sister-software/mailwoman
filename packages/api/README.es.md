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

# @mailwoman/api

Sirve la API HTTP unificada de Mailwoman y las API OGC conformes a estándares (Common, Features, Search y DGGS Part 1) desde una única aplicación ligera de Hono, con documentación OpenAPI 3.1 en vivo.

`@mailwoman/api` es independiente del motor y sigue estándares web (basado en `fetch`), de modo que la misma aplicación funciona en Node.js, Cloudflare Workers o Deno. A diferencia de los paquetes hermanos de reemplazo directo de Mailwoman ([`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim), [`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon) y [`@mailwoman/libpostal`](https://www.npmjs.com/package/@mailwoman/libpostal)), sus rutas nativas utilizan esquemas estrictos validados con Zod y sobres JSON coherentes.

## Instalación

```sh
npm install @mailwoman/api @mailwoman/api-kit
```

## Inicio rápido

```ts
import { createMailwomanAPI, type MailwomanAPIEngine } from "@mailwoman/api"
import { serveNode } from "@mailwoman/api-kit"

const engine: MailwomanAPIEngine = {
	parse: async (address, opts) => {
		/* return { input, components, tree, debug } from your Mailwoman pipeline */
	},
	geocode: async (address) => {
		/* return GeocodeResult */
	},
}

const app = createMailwomanAPI(engine)
serveNode({ fetch: app.fetch, port: 9895, hostname: "0.0.0.0" })
```

Todos los métodos de `MailwomanAPIEngine` son opcionales. Un método omitido responde con `501` (`/parse`) o `503` (`/geocode`, `/batch`, `/reverse`, `/resolve`, `/reload`). `/format` está integrado en el paquete mediante [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) y funciona sin ningún método de motor.

Para un servidor exclusivamente OGC, importa `createOGCApp` desde `@mailwoman/api` o `@mailwoman/api/ogc`.

## Endpoints

### Rutas nativas de Mailwoman

| Endpoint        | Método    | Cuerpo / consulta                              | Cuando falta el método del motor |
| --------------- | --------- | ---------------------------------------------- | -------------------------------- |
| `/parse`        | GET, POST | `{ address, debug? }` o `?address=`            | `501`                            |
| `/parse/batch`  | POST      | `{ addresses: string[], debug?, input_mode? }` | `501`                            |
| `/geocode`      | POST      | `{ address }`                                  | `503`                            |
| `/batch`        | POST      | `{ addresses: string[] }`                      | `503`                            |
| `/reverse`      | GET, POST | `{ lat, lon, layers?, limit? }` o consulta     | `503`                            |
| `/resolve`      | POST      | `{ tree: AddressTree, opts? }`                 | `503`                            |
| `/reload`       | POST      | —                                              | `503`                            |
| `/format`       | POST      | `{ components, country, options? }`            | siempre disponible               |
| `/health`       | GET       | —                                              | `200` (estado + tiempo activo)   |
| `/metrics`      | GET       | —                                              | siempre disponible               |
| `/openapi.json` | GET       | —                                              | siempre disponible               |

### Rutas OGC API (Common, Features, Search, DGGS Part 1)

Se montan automáticamente cuando pasas `options.ogc`:

| Endpoint                         | Método | Parámetros de consulta             | Notas                                  |
| -------------------------------- | ------ | ---------------------------------- | -------------------------------------- |
| `/`                              | GET    | `?f=json\|html`                    | Página inicial OGC                     |
| `/conformance`                   | GET    | `?f=json\|html`                    | Clases de conformidad OGC              |
| `/api`                           | GET    | `?f=json`                          | Documento OpenAPI 3.1 de OGC           |
| `/collections`                   | GET    | `?f=json\|html`                    | Colecciones registradas                |
| `/collections/{id}`              | GET    | `?f=json\|html`                    | Resumen de una colección               |
| `/collections/{id}/items`        | GET    | `?bbox=&limit=&offset=&f=`         | Activación opcional (`ogc.serveItems`) |
| `/search`                        | GET    | `?q=&collections=&bbox=&limit=&f=` | OGC API Search                         |
| `/dggs`                          | GET    | `?f=json\|html`                    | Catálogo DGGS Part 1                   |
| `/dggs/{dggrsId}`                | GET    | `?f=json\|html`                    | Metadatos DGGRS                        |
| `/dggs/{dggrsId}/zones/{zoneId}` | GET    | `?f=json\|html`                    | Resumen de zona                        |

Todas las respuestas de error devuelven `{ error: string, detail?: string }`. Los errores de validación de solicitudes se asignan al mismo sobre en lugar de exponer errores sin procesar de Zod.

## Opciones

Pasa un segundo argumento a `createMailwomanAPI(engine, options?)`:

- `cors` — envía encabezados CORS permisivos (`Access-Control-Allow-Origin: *`, `GET, POST, OPTIONS`) de forma predeterminada. Configúralo como `false` detrás de un proxy inverso que gestione CORS.
- `bodyLimitBytes` — limita el tamaño del cuerpo de la solicitud antes del almacenamiento en búfer (predeterminado `2 MiB`, devuelve `413`).
- `batchMax` — limita la longitud de `addresses` en `POST /batch` y `POST /parse/batch` (predeterminado `500`, devuelve `413`).
- `osmProtection` — configura límites de tasa por clave y cuotas diarias (`rateLimit`), registro de enumeración secuencial de números de casa (`enumeration`), exclusión por lotes (`excludeFromBatch`, predeterminado `true`) y extracción personalizada de clave de cliente (`clientKey`).
- `ogc` — monta las rutas OGC API Common, Features, Search y DGGS Part 1 utilizando tu `OGCEngine`, `baseURL` opcional, `dggsLayerReader` opcional y `serveItems` opcional (`false` de forma predeterminada).

## Procedencia de coordenadas y salvaguardas de OpenStreetMap

Cada `GeocodeResult` nombra textualmente su registro de origen en `coordinate_source` (o `null` para centroides administrativos, lugares o Plus Codes):

```json
{
	"resolution_tier": "address_point",
	"coordinate_source": { "source": "openstreetmap:nz", "release": "2026-08-06" }
}
```

Cuando un motor conectado devuelve un resultado o corroboración `openstreetmap:`, `@mailwoman/api` aplica automáticamente cuatro salvaguardas sin afectar los niveles que no provienen de OSM:

- **Límite de tasa y cuota por clave:** limita cada clave de cliente a 60 resultados provenientes de OSM por minuto y 1.000 por día (`429` con `Retry-After`).
- **Exclusión en lotes:** pasa `excludeOSMSources: true` en `POST /batch` y elimina corroboraciones secundarias de OSM.
- **Atribución HTTP y JSON:** añade `X-Data-Attribution`, `Link: <https://www.openstreetmap.org/copyright>; rel="copyright"` y un objeto `attribution` por resultado.
- **Registro de enumeración secuencial:** realiza un seguimiento de los números de casa distintos por calle en memoria LRU acotada y registra advertencias `osm_enumeration_suspected`.

## Métricas

`POST /geocode` y `POST /batch` registran instantáneas de latencia mediante [`@mailwoman/api-kit`](https://www.npmjs.com/package/@mailwoman/api-kit). `GET /metrics` expone percentiles de latencia en vivo y recuentos por nivel.

## Licencia

Con licencia dual bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de publicación de código fuente de AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
