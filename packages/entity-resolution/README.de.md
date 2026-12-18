<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-active.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/entity-resolution

Deduplizieren und verknüpfen Sie uneinheitliche Kontakt- und Organisationsdatensätze anhand aufgelöster Koordinaten und strukturierter Kennungen. Lesen Sie tabellarische Zeilen ein, führen Sie die vollständige Pipeline aus Blocking, Scoring und Clustering mit einem kalibrierten Scorer aus und exportieren Sie kanonische Entitäten als GeoJSON oder interaktive Karten.

## Installation

```sh
npm install @mailwoman/entity-resolution
```

## Schnellstart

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

Übergeben Sie `geocodeAddress` an `ingestRows()`, damit Koordinaten vor dem Blocking angehängt werden. `resolveEntities()` läuft synchron und überspringt nicht geokodierte Entitäten beim Export mit `toGeoJSON()`.

## Pipeline-Standardwerte

- **Geo-first-Blocking** — um Nachbarn erweiterte räumliche Rasterzellen kombiniert mit kanonischen Adress-, Telefon- und E-Mail-Schlüsseln.
- **Kalibriertes Scoring** — liefert standardmäßig ein vortrainiertes Gradient-Boosted-Tree-Modell (`DEDUP_GBT_MODEL`) mit seinem empfohlenen Logit-Schwellenwert (`DEDUP_GBT_META.recommendedThreshold`), ergänzt durch labelfreies Fellegi-Sunter-EM und Term-Frequency-Gewichtung.
- **Cluster und Export** — Single-Linkage- oder Average-Linkage-Clustering, datensatzübergreifendes `reconcile()`, `toGeoJSON()` sowie eigenständiges MapLibre-HTML über `toMapHTML()`.

## CLI-Verwendung

Führen Sie Entity Resolution über die [`mailwoman`](https://www.npmjs.com/package/mailwoman)-CLI aus:

```sh
mailwoman registry run --sources config.json --out entities.geojson
mailwoman registry run --sources source-a.json --reconcile source-b.json
```

Siehe den [Leitfaden zum Datensatzabgleich](https://mailwoman.post/guides/match-records), [`@mailwoman/match`](https://www.npmjs.com/package/@mailwoman/match), [`@mailwoman/record`](https://www.npmjs.com/package/@mailwoman/record) und [`@mailwoman/address-id`](https://www.npmjs.com/package/@mailwoman/address-id) für grundlegende Bausteine.

## Lizenz

Doppellizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz hebt die AGPL-Pflicht zur Offenlegung des Quellcodes auf — siehe [mailwoman.post/license](https://mailwoman.post/license).
