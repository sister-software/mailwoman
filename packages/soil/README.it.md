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

# @mailwoman/soil

Consulta le distribuzioni di capacità d'uso del suolo USDA NRCS SSURGO a qualsiasi coordinata statunitense. Questo pacchetto fornisce un lettore SQLite indicizzato con H3 e la pipeline di compilazione per `soil.db`, preservando miscele pedologiche multicomponente, date di rilevamento e stati di assenza espliciti.

## Installazione

```sh
npm install @mailwoman/soil
```

Richiede Node.js `^24.22.3 || >=26.13.1`.

## Avvio rapido

```ts
import { SoilCapabilityLookup } from "@mailwoman/soil"

using lookup = new SoilCapabilityLookup({
	databasePath: "/path/to/soil.db",
})

const reading = lookup.lookup(41.5868, -93.625)

if (reading.kind === "designated" && reading.distribution) {
	console.log(reading.distribution.topClass, reading.distribution.topClassShare, reading.distribution.classShares)
	console.log(reading.surveyArea?.areaSymbol, reading.surveyArea?.saverest, reading.surveyArea?.surveySourceDate)
}
```

## Funzionalità

- **Distribuzioni di capacità ponderate per area:** La maggior parte delle unità cartografiche SSURGO contiene più componenti di suolo. Ogni cella H3 di risoluzione 9 memorizza `classShares`, `topClass`, `topClassShare`, `otherShare` e `mappedShare`, così i chiamanti vedono sempre quale quota di una cella supporta la classe principale.
- **Cinque stati di lettura distinti:** Separa i terreni classificati come preclusi alla coltivazione (classe `"8"` in `classShares`) da `unratedShare`, `notRateableShare` (acqua e roccia), `noDataShare` (`NOTCOM`/`NOTPUB`) e `unknown` al di fuori della copertura rilevata.
- **Provenienza del rilevamento a doppia data:** Registra per ciascuna area di rilevamento sia la data annuale di aggiornamento tabellare dell'NRCS (`saverest`) sia la data del rilevamento sul campo sottostante (`surveySourceDate`), il titolo e le scale cartografiche.
- **Vocabolario letterale dei terreni agricoli condizionali:** Conserva integralmente le stringhe sui terreni agricoli dell'NRCS insieme a `FarmlandScope` (`farmlandScope`) per distinguere i terreni agricoli di prima qualità definiti a livello nazionale dalle designazioni statali e locali.
- **Limiti espliciti del prodotto:** Ogni lettura include le avvertenze dell'NRCS di uso esclusivo per la pianificazione in `reading.limits`, poiché i dati SSURGO non sostituiscono le analisi del suolo in loco.

## Compilazione del database

Compila e verifica una singola area di rilevamento o un intero Stato rispetto a USDA Soil Data Access usando la CLI [`mailwoman`](https://www.npmjs.com/package/mailwoman):

```sh
# Build and verify one county survey area
mailwoman gazetteer build soil --area IA153 --verify

# Build and verify an entire state
mailwoman gazetteer build soil --region IA --verify
```

## Attribuzione dei dati

I dati di rilevamento del suolo sono informazioni pubbliche pubblicate dal U.S. Department of Agriculture, Natural Resources Conservation Service (USDA NRCS SSURGO). Ogni database compilato memorizza il credito richiesto dall'agenzia in `layer_manifest.attribution`:

> U.S. Department of Agriculture, Natural Resources Conservation Service.

## Licenza

Doppia licenza ai sensi di `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale esonera dagli obblighi di condivisione del codice sorgente AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
