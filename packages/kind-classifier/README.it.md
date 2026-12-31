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

# @mailwoman/kind-classifier

Classifica gli input geografici per tipo di query prima di eseguire il parsing completo dell'indirizzo. Identifica indirizzi strutturati, soli codici postali, sole località, incroci, caselle postali, punti di interesse notevoli e intenzioni di ricerca con alternative ordinate.

## Installazione

```sh
npm install @mailwoman/kind-classifier @mailwoman/normalize @mailwoman/postcode
```

## Avvio rapido

```ts
import { classifyKindSync } from "@mailwoman/kind-classifier"
import { normalize } from "@mailwoman/normalize"
import { computeQueryShape } from "@mailwoman/postcode/recognizer/query-shape"

const input = normalize("1600 Amphitheatre Pkwy, Mountain View, CA 94043")
const shape = computeQueryShape(input)
const result = classifyKindSync(input, shape)

console.log(result.kind, result.confidence) // "structured_address"
console.log(result.alternatives)
```

## Tipi di query

| Tipo                                    | Esempio                                                                                   |
| --------------------------------------- | ----------------------------------------------------------------------------------------- |
| `structured_address`                    | `"1600 Amphitheatre Pkwy, Mountain View, CA 94043"`                                       |
| `postcode_only`                         | `"94043"` oppure `"SW1A 1AA"`                                                             |
| `locality_only`                         | `"Mountain View"`                                                                         |
| `intersection`                          | `"Market St & Van Ness Ave"`                                                              |
| `po_box`                                | `"PO Box 12345"`                                                                          |
| `landmark`                              | `"Eiffel Tower"`                                                                          |
| `near_me`, `route_pair`, `bare_toponym` | Indicatori di intenzione spaziale e di navigazione                                        |
| `poi_query`, `poi_category`             | Query su punti di interesse quando viene fornito un `poiLexicon` a `createKindClassifier` |
| `vague`                                 | Testo non strutturato con segnale strutturale basso                                       |

## API

- `classifyKindSync(input, shape)` — classificatore sincrono e puro che restituisce `QueryKindResult` (`kind`, `confidence`, `alternatives`, `intentMarkers`).
- `classifyKind(input, shape, locale?)` — variante asincrona conforme all'interfaccia `RuntimePipelineStages` di `@mailwoman/core`.
- `createKindClassifier({ poiLexicon })` — costruisce un classificatore che assegna punteggi anche a `poi_query` e `poi_category` tramite una ricerca di frasi POI iniettata, senza includere dizionari nel pacchetto.
- I singoli scorer (`scoreStructuredAddress`, `scorePostcodeOnly`, `scoreLocalityOnly`, `scoreIntersection`, `scorePoBox`, `scoreLandmark`, `scoreVenueLandmark`, `scoreVague`, `scoreNearMe`, `scoreRoutePair`, `scoreBareToponym`) e `deriveIntentMarkers` sono esportati per composizioni personalizzate.

## Correlati

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — `computeQueryShape` fornisce caratteristiche strutturali alla classificazione
- [`@mailwoman/locale-hint`](https://www.npmjs.com/package/@mailwoman/locale-hint) — rileva il locale della query
- [`@mailwoman/phrase-grouper`](https://www.npmjs.com/package/@mailwoman/phrase-grouper) — propone intervalli candidati di frasi
- [Documentazione di Mailwoman](https://mailwoman.post)

## Licenza

Doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale esonera dagli obblighi AGPL di condivisione del codice sorgente — vedi [mailwoman.post/license](https://mailwoman.post/license).
