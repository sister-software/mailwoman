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

# @mailwoman/corpus

Costruisce set di dati di etichettatura di sequenze BIO allineati per carattere per addestrare parser di indirizzi postali. Questo pacchetto unifica adattatori di indirizzi per paese, generatori sintetici di stress, controlli sulle policy di licenza e un registro globale delle fonti di indirizzi in un'unica pipeline.

## Installazione

```sh
npm install @mailwoman/corpus
```

## Avvio rapido

```ts
import { buildCorpus, RECIPES_BY_NAME, runAdapter } from "@mailwoman/corpus"
import { readAddressSourceRegister } from "@mailwoman/corpus/source-register"
import type { CanonicalRow, LabeledRow } from "@mailwoman/corpus/types"
import { alignRow } from "@mailwoman/corpus/utils"
```

Esegui acquisizioni e ricette sintetiche tramite la CLI [`mailwoman`](https://www.npmjs.com/package/mailwoman):

```sh
mailwoman corpus fetch geonames-postal
mailwoman corpus recipe boundary-stress --count 10000 --out /tmp/boundary-stress.jsonl
```

## Famiglie di fonti supportate

| Fonte              | Ruolo                                                                                                |
| ------------------ | ---------------------------------------------------------------------------------------------------- |
| Registri nazionali | Set di dati governativi ufficiali sugli indirizzi come Francia BAN, Australia G-NAF e Corea Juso.    |
| OpenAddresses      | Cataloghi governativi aperti di punti di indirizzo in decine di giurisdizioni.                       |
| US NAD             | Record della US National Address Database.                                                           |
| libpostal          | Dizionari multilingue di strade, località e componenti postali.                                      |
| Overture Maps      | Estratti globali del tema indirizzi.                                                                 |
| Ricette sintetiche | Righe di addestramento generate per stress sui confini, varianti d'ordine e variazioni di maiuscole. |
| OpenStreetMap      | Estratti ODbL opzionali esclusi automaticamente con policy prive di obblighi share-alike.            |

## Funzionalità principali

- **Allineamento BIO per offset di caratteri (`alignRow`):** Allinea gli intervalli dei componenti alle stringhe di indirizzo grezze anziché a copie normalizzate, mettendo in quarantena le righe che falliscono l'allineamento invece di produrre etichette rumorose.
- **Provenienza e ruoli delle fonti:** Contrassegna ogni riga con `SourceProvenance` (`source`, `source_id`, `corpus_version`, `license`) e un `AddressRole` esplicito (immobile, recapito postale, struttura, studio o sede legale).
- **Applicazione delle policy di licenza:** Valuta le espressioni di licenza SPDX registrate in fase di compilazione in modo che `--license-policy share-alike-free` blocchi licenze share-alike o ambigue prima che le righe entrino negli split di addestramento.
- **Registro globale delle fonti di indirizzi (`@mailwoman/corpus/source-register`):** Traccia 250 giurisdizioni ISO e centinaia di fonti di indirizzi candidate con controlli verificabili tramite `ingestEligibilityProblems()`.
- **Acquisizione di strutture pubbliche:** Fornisce elenchi ufficiali di strutture e uffici postali per `mailwoman gazetteer build structures`.

## Pacchetti correlati

- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural) carica ed esegue modelli addestrati di parsing degli indirizzi.
- [`@mailwoman/gazetteer`](https://www.npmjs.com/package/@mailwoman/gazetteer) costruisce database amministrativi, di codici postali e di POI.
- [`mailwoman`](https://www.npmjs.com/package/mailwoman) fornisce la CLI completa e la libreria di parsing.

## Licenza

Doppia licenza sotto `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale elimina gli obblighi di condivisione del codice sorgente della AGPL — vedi [mailwoman.post/license](https://mailwoman.post/license).
