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

# @mailwoman/resolver-wof-wasm

Un resolvedor de lugares de Who's On First en el navegador impulsado por [`@sqlite.org/sqlite-wasm`](https://www.npmjs.com/package/@sqlite.org/sqlite-wasm). Consulta bases de datos SQLite alojadas de varios gigabytes directamente desde el navegador mediante solicitudes HTTP de rango de bytes multiplexadas, o abre bases de datos más pequeñas en memoria.

## Instalación

```sh
npm install @mailwoman/resolver-wof-wasm @sqlite.org/sqlite-wasm
```

## Inicio rápido

Abre una base de datos de candidatos alojada mediante solicitudes HTTP `Range` con `openRangeDatabase` y consúltala a través de `WOFCandidateTableLookup`:

```ts
import { openRangeDatabase } from "@mailwoman/resolver-wof-wasm/httpvfs/database"
import { WOFCandidateTableLookup } from "@mailwoman/resolver-wof-wasm/httpvfs/resolver"

const database = await openRangeDatabase("https://example.com/candidate.db", "/sqlite")
const lookup = new WOFCandidateTableLookup(database)

const matches = await lookup.findPlace({
	text: "Springfield",
	placetype: "locality",
	country: "US",
	limit: 5,
})

lookup.close()
```

El segundo argumento de `openRangeDatabase` es un directorio del mismo origen que contiene los archivos de ejecución de SQLite preparados (`range-worker.js`, `fetch-helper.js` y `@sqlite.org/sqlite-wasm`). Llama a `stageSQLiteRuntimeAssets` desde `@mailwoman/resolver-wof-wasm/host-assets` durante la compilación para copiar esos archivos en su lugar. El servidor de la base de datos debe responder a las solicitudes `Range` con `206 Partial Content` y `Content-Range`.

## Estrategias de carga

- **Lecturas por rango de bytes (`openRangeDatabase`):** Multiplexa las bases de datos abiertas a través de un único Web Worker compartido por cada URL de entorno de ejecución preparado, respaldado por una caché LRU de bloques de 64 MiB en fragmentos de 64 KiB. Cuando el aislamiento entre orígenes (`COOP` y `COEP`) está habilitado, un asistente de recuperación anidado transmite lecturas por rango de forma asíncrona sobre `SharedArrayBuffer`. Cuando se cierra el último identificador, el worker compartido finaliza y libera su heap de WebAssembly.
- **Lecturas de archivo completo en el worker (`openWholeDatabase`):** Descarga una base de datos compacta (incluidos archivos `.gz`) en memoria dentro del worker compartido para índices sin conexión de una sola solicitud.
- **FTS5 directo en memoria (`loadSlimWOFDatabase` + `WOFWasmPlaceLookup`):** Carga un archivo SQLite de WOF pequeño o un `Uint8Array` directamente en `@sqlite.org/sqlite-wasm` para despliegues estáticos independientes:

```ts
import { loadSlimWOFDatabase, WOFWasmPlaceLookup } from "@mailwoman/resolver-wof-wasm"
import wasmURL from "@sqlite.org/sqlite-wasm/sqlite3.wasm?url"

const { db } = await loadSlimWOFDatabase({ source: "/static/wof.db", wasmURL })
using lookup = new WOFWasmPlaceLookup({ db })

const matches = await lookup.findPlace({ text: "Springfield", placetype: "locality", country: "US" })
```

## Consultas y clientes alojados

| Subruta                                         | Función                                                                                                    |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `@mailwoman/resolver-wof-wasm/httpvfs/database` | `openRangeDatabase`, `openWholeDatabase`, `rangeWorkerMemory`, `isSQLiteReadFailure`                       |
| `@mailwoman/resolver-wof-wasm/httpvfs/resolver` | `WOFCandidateTableLookup` y `makeRangePolygonLookup`                                                       |
| `@mailwoman/resolver-wof-wasm/host-assets`      | Asistente de compilación `stageSQLiteRuntimeAssets` para Vite y servidores estáticos                       |
| `@mailwoman/resolver-wof-wasm/browser-cascade`  | Cascada de selección de marcadores en el navegador alineada con los niveles postales de `@mailwoman/codex` |
| `@mailwoman/resolver-wof-wasm/remote/*`         | Clientes HTTP tipados para rutas alojadas de autocompletado, geometría, POI y calles                       |

## Relacionados

- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — resolución a nivel de árbol y pasadas de coherencia
- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) — equivalente SQLite para Node.js
- [Documentación de Mailwoman](https://mailwoman.post)

## Licencia

Con doble licencia bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartición de código fuente de AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license). Los datos de Who's On First tienen licencia independiente bajo CC-BY 4.0.
