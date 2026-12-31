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

# @mailwoman/postcode

Internationale Postleitzahlen-Syntaxvalidierung, Span-Erkennung, Prüfungen zur Teilvervollständigung und Zero-Copy-Binärleser für Postleitzahlen. Alle Funktionen arbeiten vollständig im Arbeitsspeicher auf Zeichenketten oder `Uint8Array`-Puffern ohne Dateisystemabhängigkeiten.

## Installation

```sh
npm install @mailwoman/postcode
```

## Schnellstart

```ts
import { acceptPostcode, countriesFromPostcodeFormat, subregionsForPostcode } from "@mailwoman/postcode"

acceptPostcode("SW1A 1AA", "GB") // true
countriesFromPostcodeFormat("110 00") // ["CZ", "SK", "SE", "GR"]
subregionsForPostcode("35203", "US") // [{ key: "AL", isoid: "AL" }]
```

Prüfen Sie, ob ein unvollständiges Postleitzahlen-Präfix zu einem gültigen Code vervollständigt werden kann, oder erkennen Sie Postleitzahlen-Spans innerhalb einer vollständigen Adresszeile:

```ts
import { canComplete } from "@mailwoman/postcode"
import { findPostcodeSpans } from "@mailwoman/postcode/postal-spans"

canComplete("SW1A", { countries: ["GB"] })
findPostcodeSpans("10 Downing Street, London SW1A 2AA")
```

## Syntax, Zugehörigkeit und Geografie

`@mailwoman/postcode` trennt drei unterschiedliche Fragestellungen klar voneinander:

- **Syntax (`acceptPostcode`, `hasPostcodeForm`, `countriesFromPostcodeFormat`, `canComplete`):** Prüft, ob ein vollständiger oder teilweiser Wert der Postleitzahlen-Grammatik eines Landes entspricht (einschließlich gängiger Schreibvarianten wie US-ZIP+4 ohne Bindestrich). Ein gemeinsam genutztes Format wie fünf Ziffern liefert jedes passende Land zurück.
- **Zugehörigkeit (`PostcodeBinaryLookup`, `RangePostcodeBinaryLookup`, `PostcodePrefixIndexLookup`):** Liest kompakte `PCB1`-Binärdateien für exakte Codes und `PFX1`-Präfixindizes aus einem `Uint8Array` oder per HTTP-Byte-Range, um vergebene Codes zu prüfen, ohne eine JavaScript-Hashtabelle zu laden.
- **Geografie (`subregionsForPostcode`, `candidateSystemsForPostcode`, `isUnitGradePostcodeHit`, `areaPostcodeLeadsLocality`):** Ordnet Präfixe Teilregionen zu und stellt gemessene Granularitätsstufen für Postleitzahlen bereit (Gebäude-/Einheitsebene vs. Gebietsebene).

## Subpath-Exporte

| Subpath                                      | Zentrale Exporte                                                                                                                                                                                                             |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@mailwoman/postcode`                        | `acceptPostcode`, `hasPostcodeForm`, `canComplete`, `countriesFromPostcodeFormat`, `subregionsForPostcode`, `normalizePostcodeDisplay`, `candidateSystemsForPostcode`, `isUnitGradePostcodeHit`, `areaPostcodeLeadsLocality` |
| `@mailwoman/postcode/postal-spans`           | `findPostcodeSpans`                                                                                                                                                                                                          |
| `@mailwoman/postcode/recognizer/postal`      | Grammatikfamilie `postal`, `postalCandidates`, `acceptingCountries`, `splitPrintedPostcode`                                                                                                                                  |
| `@mailwoman/postcode/recognizer/query-shape` | `computeQueryShape` (kombiniert die Recognizer `structure` und `postal`)                                                                                                                                                     |
| `@mailwoman/postcode/binary-resolver`        | `PostcodeBinaryLookup`, `serializePostcodeBinary`, GB-Sektor-Aggregatoren                                                                                                                                                    |
| `@mailwoman/postcode/range-binary-resolver`  | `RangePostcodeBinaryLookup`, `httpPostcodeRangeReader`                                                                                                                                                                       |
| `@mailwoman/postcode/prefix`                 | `PostcodePrefixIndexLookup`, `serializePostcodePrefixIndex`                                                                                                                                                                  |

## Verwandte Pakete

- [`@mailwoman/recognizer`](https://www.npmjs.com/package/@mailwoman/recognizer) — WebAssembly-Grammatik-Engine hinter `postal` und `computeQueryShape`
- [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) — länderspezifische Adressformatierung und Posttabellen
- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — Adressbaum-Resolver, der Postleitzahlen-Kohärenz anwendet
- [Mailwoman-Dokumentation](https://mailwoman.post)

## Lizenz

Dual-lizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz entfällt die AGPL-Pflicht zur Offenlegung des Quellcodes — siehe [mailwoman.post/license](https://mailwoman.post/license).
