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

# @mailwoman/entity-resolution

Deduplica e collega dataset disomogenei di contatti e organizzazioni utilizzando coordinate risolte e identificatori strutturati. Acquisisci righe tabellari, esegui l'intera pipeline di blocking, scoring e clustering con uno scorer calibrato ed esporta le entità canoniche in GeoJSON o mappe interattive.

## Installazione

```sh
npm install @mailwoman/entity-resolution
```

## Avvio rapido

```ts
import { ingestRows, resolveEntities, toGeoJSON } from "@mailwoman/entity-resolution"

const records = await ingestRows(
	rows,
	{ organization: "Provider Name", address: ["Street Address", "City", "State", "ZIP"] },
	{ geocodeAddress }
)

const { entities, candidatePairs, droppedBlocks } = resolveEntities(records)
const featureCollection = toGeoJSON(entities)
```

Passa `geocodeAddress` a `ingestRows()` in modo che le coordinate vengano allegate prima dell'esecuzione del blocking. `resolveEntities()` viene eseguito in modo sincrono e ignora le entità non geocodificate durante l'esportazione con `toGeoJSON()`.

## Impostazioni predefinite della pipeline

- **Blocking geo-first** — celle di griglia spaziale estese ai vicini combinate con chiavi canoniche di indirizzo, telefono ed e-mail.
- **Scoring calibrato** — include attivo per impostazione predefinita un modello pre-addestrato di alberi gradient-boosted (`DEDUP_GBT_MODEL`) alla sua soglia logit consigliata (`DEDUP_GBT_META.recommendedThreshold`), insieme a Fellegi-Sunter EM senza etichette e ponderazione per frequenza dei termini.
- **Cluster ed esportazione** — clustering a collegamento singolo o medio, `reconcile()` tra dataset, `toGeoJSON()` e HTML MapLibre autonomo tramite `toMapHTML()`.

## Utilizzo da CLI

Esegui la risoluzione di entità dalla CLI [`mailwoman`](https://www.npmjs.com/package/mailwoman):

```sh
mailwoman registry run --sources config.json --out entities.geojson
mailwoman registry run --sources source-a.json --reconcile source-b.json
```

Consulta la [guida al record matching](https://mailwoman.post/guides/match-records), [`@mailwoman/match`](https://www.npmjs.com/package/@mailwoman/match), [`@mailwoman/record`](https://www.npmjs.com/package/@mailwoman/record) e [`@mailwoman/address-id`](https://www.npmjs.com/package/@mailwoman/address-id) per i componenti di livello inferiore.

## Licenza

Doppia licenza sotto `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale elimina gli obblighi di condivisione del codice sorgente previsti da AGPL — vedi [mailwoman.post/license](https://mailwoman.post/license).
