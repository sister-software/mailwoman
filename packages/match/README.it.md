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

# @mailwoman/match

Abbina e deduplica record tra dataset disomogenei con primitive componibili di **blocking, scoring e clustering**. Confronta le coordinate risolte insieme a nomi e identificatori in modo che i record relativi allo stesso luogo vengano collegati anche quando le stringhe di indirizzo divergono.

## Installazione

```sh
npm install @mailwoman/match
```

## Avvio rapido

```ts
import {
	DEFAULT_DISTANCE_LEVELS,
	block,
	cluster,
	distanceComparison,
	exactKey,
	geoCellKey,
	scorePair,
	similarityComparison,
} from "@mailwoman/match"

const { pairs } = block(records, [geoCellKey((r) => r.coordinate), exactKey((r) => r.postalCode)])

const model = {
	lambda: 0.01,
	comparisons: [
		distanceComparison({ name: "distance", extract: (r) => r.coordinate, levels: DEFAULT_DISTANCE_LEVELS }),
		similarityComparison({
			name: "name",
			extract: (r) => r.name,
			levels: [
				{ label: "exact", minSimilarity: 1, m: 0.8, u: 0.01 },
				{ label: "high", minSimilarity: 0.88, m: 0.15, u: 0.03 },
				{ label: "different", minSimilarity: 0, m: 0.05, u: 0.96 },
			],
		}),
	],
}

const links = pairs.map(([a, b]) => ({ a, b, weight: scorePair(model, a, b).weight }))
const groups = cluster(records, links, { threshold: 2, linkage: "average" })
```

## Fasi della pipeline

- **Blocking** — `block()`, `geoCellKey()`, `exactKey()` e `conjunction()` generano coppie candidate deduplicate segnalando al contempo i blocchi sovradimensionati tramite `droppedBlocks`.
- **Scoring** — `scorePair()`, `decide()`, `jaroWinkler()`, `nameSimilarity()`, `distanceComparison()` e `spatialComparison()` calcolano pesi di log-verosimiglianza di Fellegi-Sunter per campo e probabilità di corrispondenza.
- **Calibrazione senza etichette** — `estimateParameters()` stima i pesi `m`/`u` con expectation-maximization, mentre `buildTermFrequencyTable()` + `withTermFrequency()` assegnano automaticamente un peso maggiore ai valori rari.
- **Clustering e modelli addestrati** — `cluster()` supporta union-find (`"single"`) e collegamento medio (`"average"`), `representative()` seleziona un record canonico, e `trainGBT()` + `gbtScore()` forniscono alberi gradient-boosted leggeri.

Per una pipeline chiavi in mano da CSV a GeoJSON costruita su queste primitive, usa [`@mailwoman/entity-resolution`](https://www.npmjs.com/package/@mailwoman/entity-resolution). Abbinalo a [`@mailwoman/address-id`](https://www.npmjs.com/package/@mailwoman/address-id) per join deterministici a corrispondenza esatta e a [`@mailwoman/record`](https://www.npmjs.com/package/@mailwoman/record) per i normalizzatori di campi.

## Licenza

Doppia licenza sotto `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale elimina gli obblighi di condivisione del codice sorgente previsti da AGPL — vedi [mailwoman.post/license](https://mailwoman.post/license).
