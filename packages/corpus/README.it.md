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
