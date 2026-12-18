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

# @mailwoman/bdc

Interroga le dichiarazioni di disponibilità FCC Broadband Data Collection (BDC) per blocco censuario o cella H3, esamina le fasce di velocità degli operatori e abbina i record dichiarati a prove fisiche delle infrastrutture di telecomunicazione.

## Installazione

```sh
npm install @mailwoman/bdc
```

Richiede Node.js `^24.22.3 || >=26.13.1`.

## Avvio rapido

```ts
import { BroadbandTechnologyCode, filingLandscape, pluckBroadbandTechnologyCategoryFromCode } from "@mailwoman/bdc"
import { DatabaseClient } from "@mailwoman/sqlite/client"

using db = new DatabaseClient("/path/to/bdc.db", { readOnly: true })

const landscape = await filingLandscape(db, {
	geoids: ["360470504012000"],
})

console.log(landscape.vintage, landscape.surveyed_block_count, landscape.filings)
console.log(pluckBroadbandTechnologyCategoryFromCode(BroadbandTechnologyCode.OpticalCarrierFiber)) // "FIBER"
```

## Funzionalità

- **Riepilogo delle dichiarazioni per blocco (`filingLandscape`, `geoidCellResolver`):** Riepiloga il conteggio distinto dei blocchi per operatore in base al codice tecnologico e alla fascia di velocità in download (`under-25`, `25-100`, `100-1000`, `gigabit`), mantenendo distinti i blocchi rilevati dalle aree non rilevate.
- **Prove sulle dichiarazioni di banda larga (`plausibilityCheck`, `nearestInfrastructure`):** Combina i riepiloghi delle dichiarazioni BDC con i k POI di infrastrutture di telecomunicazione più vicini (`telecom_exchange`, `telecom_cabinet`, `data_center`, `tower_comms`) e restituisce un'astensione quando i dati di rilevazione non sono disponibili.
- **Integrazione con dossier (`bdcLayerReadings`, `bdcTechnologyLayer`):** Converte le dichiarazioni via cavo e fibra a livello di blocco in letture di livello datate per [`@mailwoman/dossier`](https://www.npmjs.com/package/@mailwoman/dossier).
- **Tecnologie FCC tipizzate:** Esporta `BroadbandTechnologyCode`, `BroadbandTechnologyCategory` e helper di ricerca per categoria relativi ai codici DSL, cavo, fibra, wireless fisso e satellite.
- **SDK di costruzione del database (`@mailwoman/bdc/sdk/*`):** Scarica, analizza e importa i CSV di disponibilità FCC in un livello SQLite sigillato `bdc.db` indicizzato su GEOID di blocchi censuari a 15 cifre e celle H3.

## Confine con CostQuest Fabric

La FCC BDC Fabric (che associa i valori `location_id` delle Broadband Serviceable Location ai punti edificio e alle particelle) è concessa in licenza da CostQuest Associates. Questo pacchetto non acquisisce, non distribuisce e non deriva mai dati dalla Fabric. Ogni `location_id` memorizzato rimane una chiave di join opaca che gli utenti con licenza Fabric possono collegare alla propria copia, mentre tutta l'indicizzazione spaziale integrata opera a granularità di blocco censuario e cella H3.

## Attribuzione dei dati

Le dichiarazioni pubbliche di disponibilità FCC Broadband Data Collection sono opere del Governo degli Stati Uniti (Federal Communications Commission).

## Licenza

Con doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale elimina gli obblighi di condivisione del codice sorgente AGPL — vedere [mailwoman.post/license](https://mailwoman.post/license).
