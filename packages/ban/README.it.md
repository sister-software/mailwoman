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
