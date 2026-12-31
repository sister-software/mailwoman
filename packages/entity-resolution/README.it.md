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
