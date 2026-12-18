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
