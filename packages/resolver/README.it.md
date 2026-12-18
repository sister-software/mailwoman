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

# @mailwoman/resolver

Risolvi gli span analizzati di un `AddressTree` in luoghi reali, coordinate e gerarchia amministrativa. `@mailwoman/resolver` gestisce il ranking dei candidati, i controlli di coerenza geografica e l'ordinamento per specificità, restando indipendente da qualsiasi database o livello di trasporto specifico.

## Installazione

```sh
npm install @mailwoman/resolver
```

## Avvio rapido

Abbina `createWOFResolver` a qualsiasi `ResolverBackend`, come [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) in Node o [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm) nel browser:

```ts
import { createWOFResolver } from "@mailwoman/resolver"
import { WOFSQLitePlaceLookup } from "@mailwoman/resolver-wof-sqlite"

using backend = new WOFSQLitePlaceLookup({ databasePath: "/path/to/admin.db" })
const resolver = createWOFResolver(backend)

const resolved = await resolver.resolveTree(tree)
```

`resolveTree` restituisce un nuovo `AddressTree` in cui i nodi abbinati includono `lat`, `lon`, un `placeID` con prefisso della sorgente (come `wof:85940195`) e i metadati del resolver. Gli span non abbinati restano invariati.

## Architettura indipendente dal backend

`createWOFResolver` accetta qualsiasi oggetto conforme a `ResolverBackend` di `@mailwoman/core/resolver`. Usa `RemoteResolver` di `@mailwoman/resolver` per delegare la risoluzione dell'albero tramite HTTP quando non è disponibile un gazetteer locale.

Due invarianti valgono per ogni backend:

- **Le coordinate mancanti restano assenti.** I record del gazetteer privi di posizione (`0, 0`) non impostano mai `lat` o `lon`, quindi `node.lat != null` indica sempre una posizione reale.
- **Gli span non risolti restano non risolti.** Il resolver non inventa mai un centroide e non scarta uno span analizzato la cui ricerca fallisce.

## Coerenza e ranking

Una risoluzione indipendente per singolo span produce incongruenze geografiche tra omonimi. Il resolver esegue passaggi sull'intero albero per mantenere risposte coerenti:

| Sottopercorso                                    | Ruolo                                                                                 |
| ------------------------------------------------ | ------------------------------------------------------------------------------------- |
| `@mailwoman/resolver/resolve`                    | Visita top-down dell'albero con `createWOFResolver`                                   |
| `@mailwoman/resolver/admin/winner`               | `adminLadderForNodes` e `resolvedSpecificity` per selezionare il luogo vincente       |
| `@mailwoman/resolver/admin/containment`          | Partizionamento dei candidati per contenimento amministrativo                         |
| `@mailwoman/resolver/postcode/country-coherence` | Verifica della coerenza del formato del codice postale con il paese dedotto           |
| `@mailwoman/resolver/postcode/shape-coherence`   | Esclusione degli span di codice postale implausibili rispetto alla sintassi del paese |
| `@mailwoman/resolver/span-rescore`               | Uso dei nodi vicini risolti come evidenza per gli span ambigui                        |
| `@mailwoman/resolver/street/evidence`            | Ranking delle località tramite corrispondenze a livello di strada                     |
| `@mailwoman/resolver/plausibility`               | Rilevamento di coordinate risolte al di fuori del paese atteso                        |
| `@mailwoman/resolver/remote-resolver`            | Client HTTP `RemoteResolver`                                                          |

La specificità dei codici postali si adatta al sistema postale di ciascun paese: i codici postali di livello unitario (come i codici unitari GB, il PC6 olandese e gli LDU urbani canadesi) e i codici postali tedeschi granulari precedono le località, mentre i codici postali di area più ampi si posizionano al di sotto.

## Correlati

- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) — backend SQLite Who's On First per Node.js
- [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm) — backend browser Who's On First tramite WebAssembly e intervalli HTTP
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — tipi `AddressTree` e `ResolverBackend`
- [Documentazione di Mailwoman](https://mailwoman.post)

## Licenza

Doppia licenza sotto `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale esonera dagli obblighi di condivisione del codice sorgente AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
