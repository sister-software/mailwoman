<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-active.svg" alt="Español"></a>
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

Valida, analiza y cruza identificadores geográficos y lingüísticos estandarizados con tipos de TypeScript con marca nominal (`branded`) y cero llamadas de red. Cubre países ISO 3166-1, aeropuertos IATA, etiquetas de idioma BCP 47, idiomas ISO 639, sistemas de escritura ISO 15924, agrupaciones de países acotadas por fecha y un clasificador por lotes en WebAssembly acelerado con SIMD.

## Instalación

```sh
npm install @mailwoman/registry
```

## Inicio rápido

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

## Subrutas y tamaño del paquete

Importe desde subrutas específicas para que su empaquetador conserve únicamente el artefacto de búsqueda que utilice:

| Subruta                                       | Qué proporciona                                                                                            |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `@mailwoman/registry/iso3166/alpha2`          | `isCountryCodeAlpha2`, `parseCountryCodeAlpha2` (conjunto de bits de 85 bytes)                             |
| `@mailwoman/registry/iso3166/alpha3`          | `isCountryCodeAlpha3`, `parseCountryCodeAlpha3`                                                            |
| `@mailwoman/registry/iso3166/records`         | `getCountryByAlpha2`, `getCountryByAlpha3`, `getCountryByNumeric` (incluidos códigos usados anteriormente) |
| `@mailwoman/registry/iso3166/relations`       | `alpha2ForAlpha3`, `alpha3ForAlpha2`, `alpha2ForNumeric`                                                   |
| `@mailwoman/registry/iata/airports/validate`  | `isAirportCode`, `parseAirportCode`                                                                        |
| `@mailwoman/registry/iata/airports/records`   | `getAirportByIATA`, `airportsInCountry`                                                                    |
| `@mailwoman/registry/overlap/country-airport` | `isCountryAirportCollision`, `interpretCountryOrAirportCode`                                               |
| `@mailwoman/registry/bcp47/tag`               | `parseLanguageTag`, `isLanguageTag`, `impliedScript`                                                       |
| `@mailwoman/registry/iso639/languages`        | `parseLanguageSubtag`, `getLanguage` (escritura suprimida, macrolengua, ámbito)                            |
| `@mailwoman/registry/iso15924/codes`          | `parseScriptCode`, `getScript`, `unicodeScriptsOf`, `isWrittenInScript`                                    |
| `@mailwoman/registry/groupings`               | `getGrouping`, `groupingMembers`, `groupingsOf`, `isGroupingID` (agrupaciones políticas y continentales)   |
| `@mailwoman/registry/normalize`               | `canonicalSpelling` (recorte y conversión a mayúsculas explícitos con indicadores de auditoría)            |

Cada predicado comprueba las mayúsculas/minúsculas canónicas y la longitud frente a la instantánea compilada, estrechando `string` a su tipo con marca nominal. Use `inspectArtifact()` para leer el perfil y los metadatos de cobertura de cualquier artefacto.

## Clasificación por lotes en WebAssembly

Clasifique grandes lotes de códigos empaquetados de 3 letras en un solo cruce de frontera usando los módulos WebAssembly escalar o SIMD incluidos:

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

## Atribución de datos

Compilado a partir de instantáneas abiertas fijadas: afirmaciones de ISO 3166-1 y pertenencia a continentes de [Wikidata](https://www.wikidata.org/) (CC0), `airports.csv` de [OurAirports](https://ourairports.com/) (dominio público), el [IANA Language Subtag Registry](https://www.iana.org/assignments/language-subtag-registry/language-subtag-registry) (CC0 1.0) y las clasificaciones de grupos de ingresos de países del [Banco Mundial](https://www.worldbank.org/ext/en/legal/terms-conditions/datasets) (CC BY 4.0).

## Licencia

Licenciado bajo `Apache-2.0` — consulta [`LICENSE`](./LICENSE) y [`NOTICE`](./NOTICE).
