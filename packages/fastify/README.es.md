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

# @mailwoman/fastify

Agregue análisis local de direcciones, geocodificación y búsqueda de POI a cualquier aplicación Fastify 5 mediante un solo registro de plugin, sin necesidad de ningún servicio externo de geocodificación.

Registre `@mailwoman/fastify` para montar las rutas `/parse`, `/geocode`, `/poi` y `/health` compatibles con [`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api), además de un decorador tipado `fastify.mailwoman` para llamadas programáticas directas.

## Instalación

```sh
npm install @mailwoman/fastify fastify
```

## Inicio rápido

```ts
import mailwomanFastify from "@mailwoman/fastify"
import Fastify from "fastify"

const app = Fastify()
await app.register(mailwomanFastify, {
	prefix: "/geo",
	candidateDatabasePath: "/data/wof/candidate.db",
})
await app.listen({ port: 8080 })
```

```sh
curl -sX POST http://localhost:8080/geo/geocode \
  -H "content-type: application/json" \
  -d '{"address":"350 5th Ave, New York, NY 10118"}'
```

## Rutas

Cada ruta comparte los esquemas de solicitud y respuesta con `@mailwoman/api`:

| Ruta            | Cuerpo / consulta          | Respuesta                                                                                         |
| --------------- | -------------------------- | ------------------------------------------------------------------------------------------------- |
| `POST /parse`   | `{ address, input_mode? }` | Componentes analizados y árbol (`debug` es `null`)                                                |
| `GET /parse`    | `?address=`                | Igual que `POST /parse`                                                                           |
| `POST /geocode` | `{ address, input_mode? }` | `GeocodeResult` (coordenada, nivel de resolución, jerarquía administrativa, candidatos ordenados) |
| `POST /poi`     | `{ query }`                | Intención de POI y resultados (`501` cuando `poiDatabasePath` no está configurado)                |
| `GET /health`   | —                          | `{ status, uptime_s, version }`                                                                   |

Las entradas `address` o `query` ausentes o en blanco devuelven `400 { error, detail }`.

## Decorador programático

Invoque el mismo motor directamente desde cualquier manejador de Fastify:

```ts
const parsed = await app.mailwoman.parse("350 5th Ave, New York, NY 10118")
const geo = await app.mailwoman.geocode("Paris", { defaultCountry: "US" })
const poi = await app.mailwoman.poi("coffee near Union Square")
```

`geocode(text, options?)` acepta opciones por llamada:

| Opción           | Tipo                                     | Efecto                                                      |
| ---------------- | ---------------------------------------- | ----------------------------------------------------------- |
| `inputMode`      | `"auto"`, `"formatted"` o `"fragmented"` | Registro de entrada utilizado durante el análisis           |
| `bias`           | `Array<{ lat, lon, weight? }>`           | Puntos cerca de los cuales el resolutor prefiere candidatos |
| `parentPlace`    | `{ id, source, strength }`               | Entidad superior que acota cada búsqueda de esta consulta   |
| `defaultCountry` | Código ISO 3166-1 alfa-2                 | Filtro de país aplicado únicamente a esta llamada           |

## Opciones del plugin

El plugin inicializa su motor de forma diferida en la primera solicitud y lo cierra automáticamente al detenerse Fastify.

| Opción                  | Tipo               | Propósito                                                                                                               |
| ----------------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `candidateDatabasePath` | `string`           | Ruta a `candidate.db`. Habilita sesiones completas de geocodificación en las capas instaladas en `$MAILWOMAN_DATA_ROOT` |
| `resolveDatabasePath`   | `string`           | Base de datos administrativa WOF de respaldo cuando ningún nomenclátor de candidatos resuelve                           |
| `poiDatabasePath`       | `string`           | Ruta a `poi.db`. Habilita `POST /poi` y `app.mailwoman.poi`                                                             |
| `locale`                | `string`           | Fija una configuración regional de pesos para este registro (regístrelo dos veces con prefijos distintos para varios)   |
| `prefix`                | `string`           | Prefijo de ruta como `"/geo"`                                                                                           |
| `pipeline`              | `InjectedPipeline` | Función de análisis preconstruida o doble de pruebas. Omite la carga de pesos. Usted gestiona su ciclo de vida          |

Cuando se omiten tanto `candidateDatabasePath` como `resolveDatabasePath`, el plugin opera solo con pesos: `/parse` funciona sin conexión y `/geocode` devuelve los componentes analizados con `lat` y `lon` establecidos en `null`.

## Licencia

Con licencia dual bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartición de código fuente de AGPL — consulte [mailwoman.post/license](https://mailwoman.post/license).
