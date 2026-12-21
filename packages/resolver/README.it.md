<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-active.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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
import { WOFCandidateTableLookup } from "@mailwoman/resolver-wof-sqlite"

using backend = new WOFCandidateTableLookup({ databasePath: "/path/to/candidate.db" })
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
