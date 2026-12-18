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
