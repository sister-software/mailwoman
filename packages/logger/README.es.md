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

# @mailwoman/logger

Registro estructurado universal para Node.js, navegadores, Cloudflare Workers e interfaces de terminal [Ink](https://github.com/vadimdemedes/ink).

`@mailwoman/logger` resuelve tres problemas recurrentes en proyectos TypeScript full-stack y CLIs:

- **Stdout permanece limpio para tuberías y `--json`:** Cada línea de diagnóstico en Node se escribe en `stderr` (`fd 2`), por lo que encadenar un comando CLI con `jq` nunca falla por salidas de registro inesperadas.
- **Sin sobrecarga de Node ni de Pino en navegadores y Workers:** Las condiciones de exportación de `package.json` resuelven las compilaciones `browser` y `workerd` directamente a un entorno ligero basado en consola sin módulos integrados de Node ni importaciones de `pino`.
- **Sin desgarro del cursor en aplicaciones Ink:** El transporte `@mailwoman/logger/ink` almacena en búfer los registros JSON estructurados de Pino (o las llamadas directas al logger) en un almacén acotado con suscripciones para que los componentes de React muestren los registros dentro del diseño de Ink en lugar de competir con `stderr`.

## Instalación

```sh
npm install @mailwoman/logger
```

`pino` es una dependencia peer opcional. Instálalo en servicios Node cuando quieras salida JSON delimitada por saltos de línea desde `createPinoLogger`. Sin él, `createPinoLogger` recurre automáticamente al logger integrado de `stderr`.

```sh
npm install @mailwoman/logger pino
```

## Condiciones de exportación

| Punto de entrada / condición         | Comportamiento en tiempo de ejecución                                                            |
| ------------------------------------ | ------------------------------------------------------------------------------------------------ |
| `@mailwoman/logger` (`node`/default) | Lee `MAILWOMAN_LOG_LEVEL`, escribe en `stderr`, admite el backend opcional `pino`.               |
| `@mailwoman/logger` (`browser`)      | Sin módulos integrados de Node ni importaciones de `pino`; backend `console` filtrado por nivel. |
| `@mailwoman/logger` (`workerd`)      | El mismo entorno ligero para Cloudflare Workers y entornos edge.                                 |
| `@mailwoman/logger/ink`              | Sumidero acotado con suscripciones (`createInkLogSink`), puente de flujo Pino y logger Ink.      |

## Uso

### Diagnóstico de bibliotecas y CLI

`createLogger` devuelve un logger síncrono de `stderr` cuyo umbral por defecto es `MAILWOMAN_LOG_LEVEL` (o `warn` si no está definido):

```ts
import { createLogger } from "@mailwoman/logger"

const log = createLogger({ name: "resolver" })

log.debug("opened local places database")
log.warn("falling back to bundled catalog")
```

Define `MAILWOMAN_LOG_LEVEL` (`trace`, `debug`, `info`, `warn`, `error`, `fatal`) en tiempo de ejecución para inspeccionar registros de menor gravedad sin cambiar el código:

```sh
MAILWOMAN_LOG_LEVEL=debug mailwoman serve
```

### Registro JSON estructurado con Pino en Node

`createPinoLogger` carga `pino` cuando está instalado y escribe JSON delimitado por saltos de línea en `stderr` (`fd 2`) por defecto, o en cualquier `stream` grabable personalizado:

```ts
import { createPinoLogger } from "@mailwoman/logger"

const log = await createPinoLogger({ name: "api", level: "info" })

log.info({ port: 9895, workers: 4 }, "HTTP server listening")
```

### Interfaces de terminal Ink sin desgarro del cursor

Dirige los registros a un `InkLogSink` y suscríbete dentro de un efecto de React para que Ink controle cada escritura en la terminal.

Logger síncrono directo:

```tsx
import { createInkLogger, createInkLogSink, type InkLogRecord } from "@mailwoman/logger/ink"
import { Box, Text } from "ink"
import { useEffect, useState } from "react"

const sink = createInkLogSink({ maxEntries: 50 })
const log = createInkLogger(sink, { name: "serve", level: "info" })

export function LogPanel() {
	const [records, setRecords] = useState<readonly InkLogRecord[]>(() => sink.snapshot())

	useEffect(() => sink.subscribe(() => setRecords(sink.snapshot())), [])

	return (
		<Box flexDirection="column">
			{records.map((entry) => (
				<Text key={entry.id} color={entry.level === "error" ? "red" : entry.level === "warn" ? "yellow" : "gray"}>
					[{entry.level}] {entry.msg}
				</Text>
			))}
		</Box>
	)
}
```

O dirige un logger de Pino directamente al mismo sumidero con `createInkLogStream`:

```ts
import { createPinoLogger } from "@mailwoman/logger"
import { createInkLogSink, createInkLogStream } from "@mailwoman/logger/ink"

const sink = createInkLogSink({ maxEntries: 200 })
const log = await createPinoLogger({
	name: "serve",
	level: "info",
	stream: createInkLogStream(sink),
})

log.info({ port: 9895 }, "HTTP server listening")
```

### Rutas silenciosas y pruebas unitarias

Usa `silentLogger()` para suprimir el registro interno del cliente en indicadores interactivos, y `createCollectorLogger()` para validar registros emitidos sin espiar el objeto global `console`:

```ts
import { createCollectorLogger, silentLogger } from "@mailwoman/logger"

const quiet = silentLogger()
quiet.warn("discarded")

const { logger, entries } = createCollectorLogger()
logger.warn({ retries: 2 }, "retrying request")
// entries => [{ level: "warn", args: [{ retries: 2 }, "retrying request"] }]
```

## Resumen de la API

| Exportación             | Punto de entrada        | Propósito                                                                                   |
| ----------------------- | ----------------------- | ------------------------------------------------------------------------------------------- |
| `createLogger`          | `@mailwoman/logger`     | Logger síncrono de `stderr`/`console` filtrado por nivel que respeta `MAILWOMAN_LOG_LEVEL`. |
| `createPinoLogger`      | `@mailwoman/logger`     | Logger JSON asíncrono de Pino en Node con respaldo automático a `pinoLight`.                |
| `ConsoleLogger`         | `@mailwoman/logger`     | Logger compartido de `console`/`stderr` con prefijo y ámbito mediante `.prefix(label)`.     |
| `pinoLight`             | `@mailwoman/logger`     | Logger ligero filtrado por nivel compatible con niveles de gravedad de Pino (`10`–`60`).    |
| `silentLogger`          | `@mailwoman/logger`     | Logger sin efecto para rutas silenciosas y comandos que controlan `stdout`.                 |
| `createCollectorLogger` | `@mailwoman/logger`     | Recolector de registros en memoria que devuelve `{ logger, entries }` para pruebas.         |
| `readLogLevel`          | `@mailwoman/logger`     | Lee y valida `MAILWOMAN_LOG_LEVEL` con un valor de respaldo seguro.                         |
| `createInkLogSink`      | `@mailwoman/logger/ink` | Almacén observable acotado (`push`, `subscribe`, `snapshot`, `clear`).                      |
| `createInkLogStream`    | `@mailwoman/logger/ink` | Flujo `Writable` de Node que analiza líneas NDJSON de Pino en un `InkLogSink`.              |
| `createInkLogger`       | `@mailwoman/logger/ink` | Logger síncrono que envía registros estructurados directamente a un `InkLogSink`.           |
| `parsePinoLogLine`      | `@mailwoman/logger/ink` | Analiza una línea de registro NDJSON de Pino en un `InkLogRecord`.                          |

## Licencia

Con doble licencia bajo `AGPL-3.0-only OR LicenseRef-Commercial`. Consulta [https://mailwoman.post/license](https://mailwoman.post/license).
