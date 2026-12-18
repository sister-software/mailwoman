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
