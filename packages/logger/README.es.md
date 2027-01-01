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

Con licencia `MIT` (consulta [`LICENSE`](./LICENSE)). Los paquetes centrales de Mailwoman mantienen la doble licencia `AGPL-3.0-only OR LicenseRef-Commercial` (consulta [mailwoman.post/license](https://mailwoman.post/license)).
