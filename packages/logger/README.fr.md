<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-1d40bc?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/logger

Journalisation structurée universelle pour Node.js, les navigateurs, Cloudflare Workers et les interfaces terminal [Ink](https://github.com/vadimdemedes/ink).

`@mailwoman/logger` résout trois problèmes récurrents dans les projets TypeScript full-stack et les CLI :

- **`stdout` reste propre pour les pipes et `--json` :** chaque ligne de diagnostic sous Node est écrite sur `stderr` (`fd 2`), afin que la redirection d'une commande CLI vers `jq` ne soit jamais perturbée par des logs parasites.
- **Aucune surcharge Node ou Pino dans les navigateurs et Workers :** les conditions d'exportation de `package.json` résolvent les builds `browser` et `workerd` directement vers un runtime console léger, sans modules natifs Node ni import de `pino`.
- **Aucun scintillement du curseur dans les applications Ink :** le transport `@mailwoman/logger/ink` met en mémoire tampon les enregistrements JSON structurés de Pino (ou les appels directs au logger) dans un magasin borné à abonnés afin que les composants React affichent les journaux dans la mise en page Ink plutôt que d'entrer en concurrence avec `stderr`.

## Installation

```sh
npm install @mailwoman/logger
```

`pino` est une dépendance pair (`peer dependency`) optionnelle. Installez-la dans vos services Node lorsque vous souhaitez une sortie JSON délimitée par des sauts de ligne depuis `createPinoLogger`. Sans elle, `createPinoLogger` bascule automatiquement vers le logger `stderr` intégré.

```sh
npm install @mailwoman/logger pino
```

## Conditions d'exportation

| Point d'entrée / condition           | Comportement à l'exécution                                                                  |
| ------------------------------------ | ------------------------------------------------------------------------------------------- |
| `@mailwoman/logger` (`node`/default) | Lit `MAILWOMAN_LOG_LEVEL`, écrit sur `stderr`, prend en charge le backend `pino` optionnel. |
| `@mailwoman/logger` (`browser`)      | Aucun module natif Node, aucun import `pino`, backend `console` filtré par niveau.          |
| `@mailwoman/logger` (`workerd`)      | Même runtime léger pour Cloudflare Workers et les environnements edge.                      |
| `@mailwoman/logger/ink`              | Collecteur borné à abonnés (`createInkLogSink`), pont de flux Pino et logger Ink.           |

## Utilisation

### Diagnostics de bibliothèque et de CLI

`createLogger` renvoie un logger `stderr` synchrone dont le seuil par défaut correspond à `MAILWOMAN_LOG_LEVEL` (ou `warn` s'il n'est pas défini) :

```ts
import { createLogger } from "@mailwoman/logger"

const log = createLogger({ name: "resolver" })

log.debug("opened local places database")
log.warn("falling back to bundled catalog")
```

Définissez `MAILWOMAN_LOG_LEVEL` (`trace`, `debug`, `info`, `warn`, `error`, `fatal`) à l'exécution pour inspecter les journaux de sévérité inférieure sans modifier le code :

```sh
MAILWOMAN_LOG_LEVEL=debug mailwoman serve
```

### Journalisation JSON structurée avec Pino sous Node

`createPinoLogger` charge `pino` lorsqu'il est installé et écrit du JSON délimité par des sauts de ligne sur `stderr` (`fd 2`) par défaut, ou vers tout `stream` inscriptible personnalisé :

```ts
import { createPinoLogger } from "@mailwoman/logger"

const log = await createPinoLogger({ name: "api", level: "info" })

log.info({ port: 9895, workers: 4 }, "HTTP server listening")
```

### Interfaces terminal Ink sans scintillement du curseur

Acheminez les journaux vers un `InkLogSink` et abonnez-vous dans un effet React afin qu'Ink maîtrise chaque écriture dans le terminal.

Logger synchrone direct :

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

Ou redirigez un logger Pino directement vers le même collecteur avec `createInkLogStream` :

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

### Chemins silencieux et tests unitaires

Utilisez `silentLogger()` pour supprimer les journaux internes du client dans les invites interactives, et `createCollectorLogger()` pour vérifier les entrées émises sans espionner l'objet global `console` :

```ts
import { createCollectorLogger, silentLogger } from "@mailwoman/logger"

const quiet = silentLogger()
quiet.warn("discarded")

const { logger, entries } = createCollectorLogger()
logger.warn({ retries: 2 }, "retrying request")
// entries => [{ level: "warn", args: [{ retries: 2 }, "retrying request"] }]
```

## Résumé de l'API

| Export                  | Point d'entrée          | Rôle                                                                                       |
| ----------------------- | ----------------------- | ------------------------------------------------------------------------------------------ |
| `createLogger`          | `@mailwoman/logger`     | Logger `stderr`/`console` synchrone filtré par niveau respectant `MAILWOMAN_LOG_LEVEL`.    |
| `createPinoLogger`      | `@mailwoman/logger`     | Logger JSON Pino asynchrone sous Node avec bascule automatique vers `pinoLight`.           |
| `ConsoleLogger`         | `@mailwoman/logger`     | Logger `console`/`stderr` partagé à préfixe avec portée `.prefix(label)`.                  |
| `pinoLight`             | `@mailwoman/logger`     | Logger léger filtré par niveau correspondant aux niveaux de sévérité Pino (`10`–`60`).     |
| `silentLogger`          | `@mailwoman/logger`     | Logger inactif pour les chemins silencieux et les commandes qui gèrent `stdout`.           |
| `createCollectorLogger` | `@mailwoman/logger`     | Collecteur de journaux en mémoire renvoyant `{ logger, entries }` pour les tests.          |
| `readLogLevel`          | `@mailwoman/logger`     | Lit et valide `MAILWOMAN_LOG_LEVEL` avec une valeur de repli sûre.                         |
| `createInkLogSink`      | `@mailwoman/logger/ink` | Magasin observable borné (`push`, `subscribe`, `snapshot`, `clear`).                       |
| `createInkLogStream`    | `@mailwoman/logger/ink` | Flux Node `Writable` analysant les lignes NDJSON de Pino vers un `InkLogSink`.             |
| `createInkLogger`       | `@mailwoman/logger/ink` | Logger synchrone envoyant des enregistrements structurés directement dans un `InkLogSink`. |
| `parsePinoLogLine`      | `@mailwoman/logger/ink` | Analyse une ligne de journal Pino NDJSON en `InkLogRecord`.                                |

## Licence

Sous double licence `AGPL-3.0-only OR LicenseRef-Commercial`. Voir [https://mailwoman.post/license](https://mailwoman.post/license).
