<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-1d40bc?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/logger

Logging strutturato universale per Node.js, browser, Cloudflare Workers e interfacce terminale [Ink](https://github.com/vadimdemedes/ink).

`@mailwoman/logger` risolve tre problemi ricorrenti nei progetti TypeScript full-stack e nelle CLI:

- **`stdout` resta pulito per le pipe e `--json`:** ogni riga diagnostica in Node viene scritta su `stderr` (`fd 2`), così l'invio dell'output di un comando CLI a `jq` non fallisce mai a causa di log indesiderati.
- **Nessun sovraccarico di Node o Pino nei browser e nei Worker:** le condizioni di esportazione di `package.json` risolvono le build `browser` e `workerd` direttamente verso un runtime console leggero senza moduli integrati di Node e senza import di `pino`.
- **Nessun tearing del cursore nelle app Ink:** il trasporto `@mailwoman/logger/ink` memorizza i record JSON strutturati di Pino (o le chiamate dirette al logger) in uno store limitato a sottoscrizione, così i componenti React renderizzano i log dentro il layout di Ink invece di competere con `stderr`.

## Installazione

```sh
npm install @mailwoman/logger
```

`pino` è una peer dependency opzionale. Installalo nei servizi Node quando desideri output JSON delimitato da newline da `createPinoLogger`. Senza di esso, `createPinoLogger` ripiega automaticamente sul logger `stderr` integrato.

```sh
npm install @mailwoman/logger pino
```

## Condizioni di esportazione

| Punto di ingresso / condizione       | Comportamento a runtime                                                                           |
| ------------------------------------ | ------------------------------------------------------------------------------------------------- |
| `@mailwoman/logger` (`node`/default) | Legge `MAILWOMAN_LOG_LEVEL`, scrive su `stderr`, supporta il backend opzionale `pino`.            |
| `@mailwoman/logger` (`browser`)      | Nessun modulo integrato di Node, nessun import di `pino`, backend `console` filtrato per livello. |
| `@mailwoman/logger` (`workerd`)      | Lo stesso runtime leggero per Cloudflare Workers e runtime edge.                                  |
| `@mailwoman/logger/ink`              | Sink limitato con sottoscrizioni (`createInkLogSink`), bridge stream Pino e logger Ink.           |

## Utilizzo

### Diagnostica di librerie e CLI

`createLogger` restituisce un logger `stderr` sincrono la cui soglia predefinita è `MAILWOMAN_LOG_LEVEL` (oppure `warn` se non impostata):

```ts
import { createLogger } from "@mailwoman/logger"

const log = createLogger({ name: "resolver" })

log.debug("opened local places database")
log.warn("falling back to bundled catalog")
```

Imposta `MAILWOMAN_LOG_LEVEL` (`trace`, `debug`, `info`, `warn`, `error`, `fatal`) a runtime per ispezionare log di severità inferiore senza modificare il codice:

```sh
MAILWOMAN_LOG_LEVEL=debug mailwoman serve
```

### Logging JSON strutturato con Pino in Node

`createPinoLogger` carica `pino` quando è installato e scrive JSON delimitato da newline su `stderr` (`fd 2`) per impostazione predefinita, oppure verso qualsiasi `stream` scrivibile personalizzato:

```ts
import { createPinoLogger } from "@mailwoman/logger"

const log = await createPinoLogger({ name: "api", level: "info" })

log.info({ port: 9895, workers: 4 }, "HTTP server listening")
```

### Interfacce terminale Ink senza tearing del cursore

Indirizza i log in un `InkLogSink` e sottoscriviti all'interno di un effetto React in modo che Ink gestisca ogni scrittura sul terminale.

Logger sincrono diretto:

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

Oppure collega un logger Pino direttamente allo stesso sink con `createInkLogStream`:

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

### Percorsi silenziosi e test unitari

Usa `silentLogger()` per sopprimere i log interni del client nei prompt interattivi e `createCollectorLogger()` per verificare i record emessi senza intercettare l'oggetto globale `console`:

```ts
import { createCollectorLogger, silentLogger } from "@mailwoman/logger"

const quiet = silentLogger()
quiet.warn("discarded")

const { logger, entries } = createCollectorLogger()
logger.warn({ retries: 2 }, "retrying request")
// entries => [{ level: "warn", args: [{ retries: 2 }, "retrying request"] }]
```

## Riepilogo delle API

| Esportazione            | Punto di ingresso       | Scopo                                                                                       |
| ----------------------- | ----------------------- | ------------------------------------------------------------------------------------------- |
| `createLogger`          | `@mailwoman/logger`     | Logger sincrono `stderr`/`console` filtrato per livello che rispetta `MAILWOMAN_LOG_LEVEL`. |
| `createPinoLogger`      | `@mailwoman/logger`     | Logger JSON Pino asincrono in Node con fallback automatico su `pinoLight`.                  |
| `ConsoleLogger`         | `@mailwoman/logger`     | Logger `console`/`stderr` condiviso con prefisso e scope `.prefix(label)`.                  |
| `pinoLight`             | `@mailwoman/logger`     | Logger leggero filtrato per livello compatibile con i livelli di severità Pino (`10`–`60`). |
| `silentLogger`          | `@mailwoman/logger`     | Logger no-op per percorsi silenziosi e comandi che gestiscono `stdout`.                     |
| `createCollectorLogger` | `@mailwoman/logger`     | Raccoglitore di log in memoria che restituisce `{ logger, entries }` per i test.            |
| `readLogLevel`          | `@mailwoman/logger`     | Legge e valida `MAILWOMAN_LOG_LEVEL` con un fallback sicuro.                                |
| `createInkLogSink`      | `@mailwoman/logger/ink` | Store osservabile limitato (`push`, `subscribe`, `snapshot`, `clear`).                      |
| `createInkLogStream`    | `@mailwoman/logger/ink` | Stream Node `Writable` che analizza righe NDJSON di Pino in un `InkLogSink`.                |
| `createInkLogger`       | `@mailwoman/logger/ink` | Logger sincrono che invia record strutturati direttamente in un `InkLogSink`.               |
| `parsePinoLogLine`      | `@mailwoman/logger/ink` | Analizza una riga di log NDJSON di Pino in un `InkLogRecord`.                               |

## Licenza

Doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial`. Consulta [https://mailwoman.post/license](https://mailwoman.post/license).
