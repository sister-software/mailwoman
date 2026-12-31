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
