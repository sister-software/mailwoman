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

# @mailwoman/recognizer

Eine deklarative WebAssembly-Grammatik-Engine, die strukturierte geografische Formate in Freitext erkennt. Ermittelt Koordinaten, Rastercodes, Ortskennungen, Fernstraßenrouten, Strukturfelder und Abfrageabsichten mit kompilierten Automaten und typisierten, validierten Nutzdaten.

Importieren Sie nur die Grammatikfamilien, die Ihre Anwendung benötigt, damit Ihr Bundle klein bleibt. Die Erkennung funktioniert bereits beim ersten Aufruf synchron ohne Einrichtung und löst auf Cloudflare Workers (`workerd`) automatisch zu statischen `.wasm`-Importen auf.

## Installation

```sh
npm install @mailwoman/recognizer
```

## Schnellstart

```ts
import { createRecognizer } from "@mailwoman/recognizer"
import { coordinates } from "@mailwoman/recognizer/coordinates"
import { spatial } from "@mailwoman/recognizer/spatial"

const recognizer = createRecognizer([coordinates, spatial])
const { recognitions } = recognizer.recognize("37.7749, -122.4194")

for (const match of recognitions) {
	if (match.validation.status === "validated") {
		console.log(match.kind, match.validation.payload)
	}
}
```

## Grammatikfamilien

Jede Familie befindet sich unter einem eigenen Subpath-Export mit kompilierten Automaten und TypeScript-Nutzdatendeklarationen:

| Subpath                             | Erkennt                                                                                                                     |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `@mailwoman/recognizer/coordinates` | Dezimalpaare, DMS-Paare, beschriftete Paare, `geo:`-URIs und Kartenkoordinaten-Segmente                                     |
| `@mailwoman/recognizer/spatial`     | Open Location Codes (Plus Codes), DIGIPIN, Japan Ouranos Spatial ID v1.2 und GeoJSON-Objekte                                |
| `@mailwoman/recognizer/identifiers` | H3-Zellindizes, präfigierte Geohashes, Who's On First IDs, Census GEOIDs und GNIS-Referenzen                                |
| `@mailwoman/recognizer/route`       | Länderspezifische Autobahn- und Routenbezeichnungen über neun Adresssysteme hinweg                                          |
| `@mailwoman/recognizer/structure`   | Zeichenklassen, Schriftzusammensetzung, Token-Klassen, Segmente und Regionsabkürzungen                                      |
| `@mailwoman/recognizer/intent`      | Räumliche Verknüpfungen (`coffee near me`), Ortszusätze, Ausfahrts- und Machbarkeitsabsichten (reines TypeScript ohne WASM) |

## Initialisierung und Ablaufverfolgung

- **Standard ohne Einrichtung:** Der Import von `@mailwoman/recognizer` führt noch keine WebAssembly-Arbeit aus. Der erste Aufruf von `recognize()` instanziiert die eingebettete Engine synchron.
- **Explizites Vorladen (`init`):** Rufen Sie `await init()` auf, wenn Sie das Binary asynchron vorladen oder in Umgebungen mit eingeschränkter synchroner Kompilierung ein eigenes `WebAssembly.Module` bereitstellen möchten.
- **Diagnose und Präfixprüfungen:** Übergeben Sie `{ trace: true }` an `recognize()`, um Automatenschritte und Validierungsablehnungen zu untersuchen, oder rufen Sie `prefixStatus()` auf, um partielle Treffer zu prüfen.

## Verwandte Pakete

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — internationale Postleitzahlen-Grammatikfamilie und `computeQueryShape`
- [`@mailwoman/spatial`](https://www.npmjs.com/package/@mailwoman/spatial) — Koordinatenmathematik und Raster-Decoder auf Basis dieser Erkennungen
- [Mailwoman-Dokumentation](https://mailwoman.post)

## Lizenz

Doppelt lizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz befreit von den AGPL-Verpflichtungen zur Quellcode-Weitergabe — siehe [mailwoman.post/license](https://mailwoman.post/license).
