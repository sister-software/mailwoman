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

# @mailwoman/postcode

Validazione sintattica di codici postali internazionali, rilevamento di intervalli (_span_), verifica di completamento parziale e lettori binari _zero-copy_ per codici postali. Tutto opera in memoria su stringhe o buffer `Uint8Array` senza dipendenze dal filesystem.

## Installazione

```sh
npm install @mailwoman/postcode
```

## Avvio rapido

```ts
import { acceptPostcode, countriesFromPostcodeFormat, subregionsForPostcode } from "@mailwoman/postcode"

acceptPostcode("SW1A 1AA", "GB") // true
countriesFromPostcodeFormat("110 00") // ["CZ", "SK", "SE", "GR"]
subregionsForPostcode("35203", "US") // [{ key: "AL", isoid: "AL" }]
```

Verifica se un prefisso parziale di codice postale può completarsi in un codice valido, oppure rileva gli intervalli di codici postali all'interno di una riga di indirizzo completa:

```ts
import { canComplete } from "@mailwoman/postcode"
import { findPostcodeSpans } from "@mailwoman/postcode/postal-spans"

canComplete("SW1A", { countries: ["GB"] })
findPostcodeSpans("10 Downing Street, London SW1A 2AA")
```

## Sintassi, appartenenza e geografia

`@mailwoman/postcode` mantiene distinte tre domande diverse:

- **Sintassi (`acceptPostcode`, `hasPostcodeForm`, `countriesFromPostcodeFormat`, `canComplete`):** Verifica se un valore completo o parziale corrisponde alla grammatica postale di un paese (incluse varianti di scrittura comuni come il codice ZIP+4 statunitense senza trattino). Un formato condiviso come cinque cifre restituisce tutti i paesi corrispondenti.
- **Appartenenza (`PostcodeBinaryLookup`, `RangePostcodeBinaryLookup`, `PostcodePrefixIndexLookup`):** Legge file binari compatti `PCB1` per codici esatti e indici di prefisso `PFX1` da un `Uint8Array` o da un intervallo di byte HTTP per verificare i codici assegnati senza caricare una tabella hash JavaScript.
- **Geografia (`subregionsForPostcode`, `candidateSystemsForPostcode`, `isUnitGradePostcodeHit`, `areaPostcodeLeadsLocality`):** Associa i prefissi alle sottoregioni ed espone i livelli misurati di granularità dei codici postali (livello unità rispetto a livello area).

## Esportazioni di sottopercorsi

| Sottopercorso                                | Esportazioni principali                                                                                                                                                                                                      |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@mailwoman/postcode`                        | `acceptPostcode`, `hasPostcodeForm`, `canComplete`, `countriesFromPostcodeFormat`, `subregionsForPostcode`, `normalizePostcodeDisplay`, `candidateSystemsForPostcode`, `isUnitGradePostcodeHit`, `areaPostcodeLeadsLocality` |
| `@mailwoman/postcode/postal-spans`           | `findPostcodeSpans`                                                                                                                                                                                                          |
| `@mailwoman/postcode/recognizer/postal`      | Famiglia grammaticale `postal`, `postalCandidates`, `acceptingCountries`, `splitPrintedPostcode`                                                                                                                             |
| `@mailwoman/postcode/recognizer/query-shape` | `computeQueryShape` (compone i riconoscitori `structure` e `postal`)                                                                                                                                                         |
| `@mailwoman/postcode/binary-resolver`        | `PostcodeBinaryLookup`, `serializePostcodeBinary`, aggregatori di settori GB                                                                                                                                                 |
| `@mailwoman/postcode/range-binary-resolver`  | `RangePostcodeBinaryLookup`, `httpPostcodeRangeReader`                                                                                                                                                                       |
| `@mailwoman/postcode/prefix`                 | `PostcodePrefixIndexLookup`, `serializePostcodePrefixIndex`                                                                                                                                                                  |

## Pacchetti correlati

- [`@mailwoman/recognizer`](https://www.npmjs.com/package/@mailwoman/recognizer) — motore grammaticale WebAssembly alla base di `postal` e `computeQueryShape`
- [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) — formattazione degli indirizzi per paese e tabelle postali
- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — risolutore dell'albero degli indirizzi che applica la coerenza dei codici postali
- [Documentazione di Mailwoman](https://mailwoman.post)

## Licenza

Doppia licenza sotto `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale esonera dagli obblighi di condivisione del codice sorgente dell'AGPL — vedi [mailwoman.post/license](https://mailwoman.post/license).
