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

# @mailwoman/ban

Aggiunge la precisione dei punti indirizzo a livello di edificio in tutta la Francia dal registro ufficiale Base Adresse Nationale (BAN). Questo pacchetto fornisce il lettore di estratti SQLite per il geocodificatore di Mailwoman e un SDK di ingestione in streaming che costruisce database nazionali a partire dai dump CSV aperti del governo.

## Installazione

```sh
npm install @mailwoman/ban
```

Richiede Node.js `^24.22.3 || >=26.13.1`.

## Avvio rapido

```ts
import { BANRegionDatabaseProvider } from "@mailwoman/ban"
import { PathBuilder } from "path-ts"

const dataRoot = new PathBuilder("/path/to/mailwoman-data")
using provider = await BANRegionDatabaseProvider.create(dataRoot)

const { addressPoints } = provider.for("FR")
```

Chiamare `BANRegionDatabaseProvider.create(dataRoot)` una volta all'avvio affinché il provider verifichi in modo asincrono gli estratti su disco e risponda in modo sincrono a `provider.for(country)` durante la geocodifica.

## Copertura e funzionalità

- **Copertura nazionale francese:** Copre la Francia metropolitana (`FR`) e i suoi cinque dipartimenti d'oltremare (`GP`, `MQ`, `GF`, `RE`, `YT`) a partire da circa 26 milioni di record ufficiali BAN.
- **Livelli edificio e strada:** Apre `address-points-fr.db` per ricerche esatte per numero civico e opzionalmente `street-centroids-fr.db` per query basate solo sulla strada.
- **Chiavi stradali allineate alla locale:** Esporta `banExtractCountryFor`, `streetLocaleForBANCountry` e `supportedBANCountries` per mantenere coerente la normalizzazione tra costruzione e interrogazione.
- **SDK di ingestione CSV:** `@mailwoman/ban/sdk/*` elabora in streaming riga per riga i dump `adresses-<dept>.csv` e `.csv.gz` delimitati da punto e virgola senza strumenti esterni di database, preservando i nomi di `lieu-dit` e sigillando il database di output in sola lettura.

## Acquisire i file sorgente BAN

Scaricare i dump CSV più recenti per dipartimento con la CLI [`mailwoman`](https://www.npmjs.com/package/mailwoman):

```sh
mailwoman corpus fetch ban
```

I database generati si trovano accanto al dizionario geografico di Mailwoman in `$MAILWOMAN_DATA_ROOT/db/ban/` e hanno precedenza sugli estratti OpenStreetMap della community durante la risoluzione.

## Attribuzione dei dati

Questo pacchetto npm distribuisce solo codice e non contiene dati BAN. I dati BAN sono pubblicati dal governo francese (`adresse.data.gouv.fr`) con licenza **Licence Ouverte / Open Licence 2.0 (Etalab)**, che consente il riutilizzo commerciale e non commerciale senza obblighi share-alike. Mostrare questa attribuzione quando si presentano risultati risolti da un database BAN:

> © les contributeurs de la Base Adresse Nationale (adresse.data.gouv.fr)

## Licenza

Con doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale elimina gli obblighi di condivisione del codice sorgente AGPL — vedere [mailwoman.post/license](https://mailwoman.post/license).
