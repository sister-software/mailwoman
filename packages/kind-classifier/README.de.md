<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-active.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/kind-classifier

Klassifiziert geografische Eingaben nach Anfrageart, bevor eine vollständige Adressanalyse ausgeführt wird. Erkennt strukturierte Adressen, reine Postleitzahlen, reine Ortsnamen, Kreuzungen, Postfächer, Sehenswürdigkeiten und Suchabsichten samt gewichteten Alternativen.

## Installation

```sh
npm install @mailwoman/kind-classifier @mailwoman/normalize @mailwoman/postcode
```

## Schnellstart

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

## Anfragearten

| Art                                     | Beispiel                                                                                   |
| --------------------------------------- | ------------------------------------------------------------------------------------------ |
| `structured_address`                    | `"1600 Amphitheatre Pkwy, Mountain View, CA 94043"`                                        |
| `postcode_only`                         | `"94043"` oder `"SW1A 1AA"`                                                                |
| `locality_only`                         | `"Mountain View"`                                                                          |
| `intersection`                          | `"Market St & Van Ness Ave"`                                                               |
| `po_box`                                | `"PO Box 12345"`                                                                           |
| `landmark`                              | `"Eiffel Tower"`                                                                           |
| `near_me`, `route_pair`, `bare_toponym` | Räumliche und navigatorische Absichtsmarker                                                |
| `poi_query`, `poi_category`             | Point-of-Interest-Anfragen, wenn ein `poiLexicon` an `createKindClassifier` übergeben wird |
| `vague`                                 | Unstrukturierter Text mit geringem Struktursignal                                          |

## API

- `classifyKindSync(input, shape)` — synchroner, reiner Klassifizierer, der `QueryKindResult` (`kind`, `confidence`, `alternatives`, `intentMarkers`) zurückgibt.
- `classifyKind(input, shape, locale?)` — asynchrone Variante passend zur Schnittstelle `RuntimePipelineStages` von `@mailwoman/core`.
- `createKindClassifier({ poiLexicon })` — erstellt einen Klassifizierer, der zusätzlich `poi_query` und `poi_category` gegen eine injizierte POI-Phrasensuche bewertet, ohne Wörterbücher zu bündeln.
- Einzelne Scorer (`scoreStructuredAddress`, `scorePostcodeOnly`, `scoreLocalityOnly`, `scoreIntersection`, `scorePoBox`, `scoreLandmark`, `scoreVenueLandmark`, `scoreVague`, `scoreNearMe`, `scoreRoutePair`, `scoreBareToponym`) sowie `deriveIntentMarkers` werden für benutzerdefinierte Kombinationen exportiert.

## Verwandte Pakete

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — `computeQueryShape` liefert Strukturmerkmale für die Klassifizierung
- [`@mailwoman/locale-hint`](https://www.npmjs.com/package/@mailwoman/locale-hint) — erkennt das Gebietsschema einer Anfrage
- [`@mailwoman/phrase-grouper`](https://www.npmjs.com/package/@mailwoman/phrase-grouper) — schlägt mögliche Phrasenspannen vor
- [Mailwoman-Dokumentation](https://mailwoman.post)

## Lizenz

Doppelt lizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz befreit von den AGPL-Pflichten zur Quellcode-Weitergabe — siehe [mailwoman.post/license](https://mailwoman.post/license).
