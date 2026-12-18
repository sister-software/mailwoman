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

# @mailwoman/dictionaries

Accedi da Node a dizionari multilingue per indirizzi inclusi nel pacchetto e a metadati postali per singolo paese senza dover gestire download esterni. Risolvi direttamente i percorsi dei file di dizionario o leggi le stopword specifiche di una lingua con una sola chiamata di funzione.

## Installazione

```sh
npm install @mailwoman/dictionaries
```

## Avvio rapido

```ts
import { readLibPostalSingleWordStopwords, resourceDictionaryPath, sslAddressSpecsPath } from "@mailwoman/dictionaries"

const stopwords = await readLibPostalSingleWordStopwords("fr")
// Set { "la", "le", "des", … }

const streetTypesFile = resourceDictionaryPath("libpostal", "en", "street_types.txt")
const countryMetadataDir = sslAddressSpecsPath().toString()
```

## Dati inclusi

- **Dizionari libpostal** — tipi di strada, indicatori direzionali, termini di unità e stopword per lingua sotto `libpostal`.
- **Metadati Google libaddressinput** — specifiche per paese relative al formato degli indirizzi e ai codici postali tramite `sslAddressSpecsPath()`.
- **Tabelle di riferimento curate** — tabelle postali e toponomastiche integrative sotto `internal`.

Tutte le funzioni di supporto per i percorsi risolvono tramite il manifest del pacchetto, così i percorsi funzionano in modo identico nei checkout locali e in `node_modules` installati.

## Attribuzione dei dati

- Dizionari [libpostal](https://github.com/openvenues/libpostal) — MIT (© 2015 openvenues).
- Metadati degli indirizzi Google [libaddressinput](https://github.com/google/libaddressinput) — Apache-2.0.
- Tabelle di riferimento derivate da [Who's On First](https://whosonfirst.org/) — consulta [whosonfirst.org/docs/licenses](https://www.whosonfirst.org/docs/licenses/).

## Licenza

Doppia licenza sotto `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale esonera dagli obblighi AGPL di condivisione del codice sorgente — consulta [mailwoman.post/license](https://mailwoman.post/license).
