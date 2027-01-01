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

# @mailwoman/registry

Valida, analizza e incrocia identificatori geografici e linguistici standardizzati con tipi TypeScript branded e zero chiamate di rete. Copre paesi ISO 3166-1, aeroporti IATA, tag di lingua BCP 47, lingue ISO 639, sistemi di scrittura ISO 15924, raggruppamenti di paesi con validità temporale e un classificatore batch WebAssembly accelerato con SIMD.

## Installazione

```sh
npm install @mailwoman/registry
```

## Guida rapida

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

## Sottopercorsi e dimensione del bundle

Importa da sottopercorsi specifici affinché il tuo bundler mantenga solo l'artefatto di ricerca che utilizzi:

| Sottopercorso                                 | Cosa fornisce                                                                                            |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `@mailwoman/registry/iso3166/alpha2`          | `isCountryCodeAlpha2`, `parseCountryCodeAlpha2` (bitset da 85 byte)                                      |
| `@mailwoman/registry/iso3166/alpha3`          | `isCountryCodeAlpha3`, `parseCountryCodeAlpha3`                                                          |
| `@mailwoman/registry/iso3166/records`         | `getCountryByAlpha2`, `getCountryByAlpha3`, `getCountryByNumeric` (inclusi i codici usati in precedenza) |
| `@mailwoman/registry/iso3166/relations`       | `alpha2ForAlpha3`, `alpha3ForAlpha2`, `alpha2ForNumeric`                                                 |
| `@mailwoman/registry/iata/airports/validate`  | `isAirportCode`, `parseAirportCode`                                                                      |
| `@mailwoman/registry/iata/airports/records`   | `getAirportByIATA`, `airportsInCountry`                                                                  |
| `@mailwoman/registry/overlap/country-airport` | `isCountryAirportCollision`, `interpretCountryOrAirportCode`                                             |
| `@mailwoman/registry/bcp47/tag`               | `parseLanguageTag`, `isLanguageTag`, `impliedScript`                                                     |
| `@mailwoman/registry/iso639/languages`        | `parseLanguageSubtag`, `getLanguage` (sistema di scrittura soppresso, macrolingua, ambito)               |
| `@mailwoman/registry/iso15924/codes`          | `parseScriptCode`, `getScript`, `unicodeScriptsOf`, `isWrittenInScript`                                  |
| `@mailwoman/registry/groupings`               | `getGrouping`, `groupingMembers`, `groupingsOf`, `isGroupingID` (raggruppamenti politici e continentali) |
| `@mailwoman/registry/normalize`               | `canonicalSpelling` (rimozione spazi e conversione in maiuscolo esplicite con flag di audit)             |

Ogni predicato verifica maiuscole/minuscole canoniche e lunghezza rispetto allo snapshot compilato, restringendo `string` al rispettivo tipo branded. Usa `inspectArtifact()` per leggere il profilo e i metadati di copertura di qualsiasi artefatto.

## Classificazione batch WebAssembly

Classifica grandi batch di codici compattati di 3 lettere in un unico attraversamento di confine usando i moduli WebAssembly scalare o SIMD inclusi:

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

## Attribuzione dei dati

Compilato da snapshot aperti fissati: asserzioni ISO 3166-1 e appartenenza ai continenti da [Wikidata](https://www.wikidata.org/) (CC0), `airports.csv` di [OurAirports](https://ourairports.com/) (pubblico dominio), [IANA Language Subtag Registry](https://www.iana.org/assignments/language-subtag-registry/language-subtag-registry) (CC0 1.0) e classificazioni per fascia di reddito dei paesi della [Banca Mondiale](https://www.worldbank.org/ext/en/legal/terms-conditions/datasets) (CC BY 4.0).

## Licenza

Concesso in licenza `Apache-2.0` — vedi [`LICENSE`](./LICENSE) e [`NOTICE`](./NOTICE).
