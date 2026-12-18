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

# @mailwoman/registry

Validiert, parst und verknüpft standardisierte geografische und sprachliche Kennungen mit gebrandeten TypeScript-Typen und ohne Netzwerkaufrufe. Umfasst ISO-3166-1-Länder, IATA-Flughäfen, BCP-47-Sprachtags, ISO-639-Sprachen, ISO-15924-Schriften, zeitlich abgegrenzte Ländergruppierungen sowie einen SIMD-beschleunigten WebAssembly-Stapelklassifizierer.

## Installation

```sh
npm install @mailwoman/registry
```

## Schnellstart

```ts
import {
	alpha2ForAlpha3,
	groupingMembers,
	interpretCountryOrAirportCode,
	isCountryCodeAlpha2,
	parseLanguageTag,
	unicodeScriptsOf,
} from "@mailwoman/registry"

isCountryCodeAlpha2("GB") // true (narrows to ISO.CountryCode_3166_1_Alpha2)
alpha2ForAlpha3("AUS") // "AU"
interpretCountryOrAirportCode("AUS") // both Australia (ISO 3166-1) and Austin-Bergstrom Airport (IATA)
parseLanguageTag("JA-JPAN-JP") // canonical RFC 5646 tag: "ja-Jpan-JP"
unicodeScriptsOf("Jpan") // ["Hani", "Hira", "Kana"]
groupingMembers("eu", { at: "2026-12-10" }) // active EU member states on that date
```

## Unterpfade und Bundle-Größe

Importieren Sie aus spezifischen Unterpfaden, damit Ihr Bundler nur das tatsächlich verwendete Nachschlageartefakt beibehält:

| Unterpfad                                     | Bereitgestellter Umfang                                                                                    |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `@mailwoman/registry/iso3166/alpha2`          | `isCountryCodeAlpha2`, `parseCountryCodeAlpha2` (85-Byte-Bitset)                                           |
| `@mailwoman/registry/iso3166/alpha3`          | `isCountryCodeAlpha3`, `parseCountryCodeAlpha3`                                                            |
| `@mailwoman/registry/iso3166/records`         | `getCountryByAlpha2`, `getCountryByAlpha3`, `getCountryByNumeric` (einschließlich ehemals genutzter Codes) |
| `@mailwoman/registry/iso3166/relations`       | `alpha2ForAlpha3`, `alpha3ForAlpha2`, `alpha2ForNumeric`                                                   |
| `@mailwoman/registry/iata/airports/validate`  | `isAirportCode`, `parseAirportCode`                                                                        |
| `@mailwoman/registry/iata/airports/records`   | `getAirportByIATA`, `airportsInCountry`                                                                    |
| `@mailwoman/registry/overlap/country-airport` | `isCountryAirportCollision`, `interpretCountryOrAirportCode`                                               |
| `@mailwoman/registry/bcp47/tag`               | `parseLanguageTag`, `isLanguageTag`, `impliedScript`                                                       |
| `@mailwoman/registry/iso639/languages`        | `parseLanguageSubtag`, `getLanguage` (unterdrückte Schrift, Makrosprache, Geltungsbereich)                 |
| `@mailwoman/registry/iso15924/codes`          | `parseScriptCode`, `getScript`, `unicodeScriptsOf`, `isWrittenInScript`                                    |
| `@mailwoman/registry/groupings`               | `getGrouping`, `groupingMembers`, `groupingsOf`, `isGroupingID` (politische und Kontinentgruppierungen)    |
| `@mailwoman/registry/normalize`               | `canonicalSpelling` (explizites Trimmen und Umwandeln in Großbuchstaben mit Prüf-Flags)                    |

Jedes Prädikat prüft kanonische Groß-/Kleinschreibung und Länge gegen den kompilierten Snapshot und engt `string` auf den jeweiligen gebrandeten Typ ein. Verwenden Sie `inspectArtifact()`, um das Profil und die Abdeckungsmetadaten eines beliebigen Artefakts auszulesen.

## WebAssembly-Stapelklassifizierung

Klassifizieren Sie große Stapel gepackter 3-Buchstaben-Codes in einem einzigen Grenzübergang mit den gebündelten skalaren oder SIMD-WebAssembly-Modulen:

```ts
import { readFile } from "node:fs/promises"

import { ClassifyMask, createRegistry, preferredWasmVariant, registryWasmURL } from "@mailwoman/registry/wasm"

const wasm = await readFile(registryWasmURL(preferredWasmVariant()))
const registry = await createRegistry({ wasm })

const packed = new TextEncoder().encode("AUSSFOGBR")
const masks = new Uint8Array(3)
registry.countryAirport.classifyManyInto(packed, masks)
// masks[0] === ClassifyMask.Country | ClassifyMask.Airport | ClassifyMask.Collision
```

## Datenquellen

Kompiliert aus festgeschriebenen offenen Snapshots: [Wikidata](https://www.wikidata.org/) ISO-3166-1- und Kontinentzugehörigkeitsangaben (CC0), [OurAirports](https://ourairports.com/) `airports.csv` (Public Domain) sowie die [IANA Language Subtag Registry](https://www.iana.org/assignments/language-subtag-registry/language-subtag-registry) (CC0 1.0).

## Lizenz

Doppellizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz befreit von den AGPL-Verpflichtungen zur Quellcode-Weitergabe — siehe [mailwoman.post/license](https://mailwoman.post/license).
