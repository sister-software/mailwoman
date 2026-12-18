<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-1d40bc?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/gazetteer

Lesen Sie Who's On First (WOF)-Datensätze, vergleichen Sie die Spezifität von Ortstypen, durchlaufen Sie mehrzweigige Verwaltungshierarchien und erstellen Sie die geografischen Ebenen, die den Geocoder von Mailwoman antreiben.

Für SQLite-Ortsabfragen zur Laufzeit siehe [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite). Für die Auflösung von Adressspannen siehe [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver).

## Installation

```sh
npm install @mailwoman/gazetteer
```

Erfordert Node.js `^24.22.3 || >=26.13.1`.

## Schnellstart

### Ortstypen vergleichen

```ts
import {
	isAtLeastAsSpecific,
	isStrictlyFiner,
	placetypeSpecificity,
} from "@mailwoman/gazetteer/whosonfirst/placetypes/specificity"

isStrictlyFiner("locality", "region") // true
isAtLeastAsSpecific("locality", "locality") // true
placetypeSpecificity("custom") // null
```

Höhere Spezifitätsränge bezeichnen feinere geografische Einheiten. Beide Vergleichshilfen geben `null` zurück, wenn einer der Ortstypen nicht eingestuft ist.

### Lokalen WOF-Datensatz lesen

```ts
import { readWOFFeature, resolveWOFDataDir } from "@mailwoman/gazetteer/whosonfirst/extract-repo"

const dataDir = await resolveWOFDataDir("/data/wof-repos", "admin", "US")

if (dataDir === null) {
	throw new Error("The US administrative repository is missing")
}

const feature = await readWOFFeature(85977539, [dataDir])

if (feature !== null) {
	console.log(feature.properties["wof:name"], feature.properties["wof:placetype"])
}
```

`pluckPlacetypeSpec` sowie die zentralen Datensatztypen (`WOFFeature`, `WOFProperties`, `ParsedWOFPlacetype`) werden sowohl aus dem Paketstamm als auch aus `@mailwoman/gazetteer/whosonfirst/placetypes/admin` exportiert.

### Mehrzweigige Hierarchien durchlaufen

```ts
import { agreedHierarchyAncestors, hierarchyAncestorsInAnyBranch } from "@mailwoman/gazetteer/whosonfirst/hierarchy"

const branches = [
	{ country_id: 1, region_id: 2, county_id: 3, locality_id: 5 },
	{ country_id: 1, region_id: 2, county_id: 4, locality_id: 5 },
]

agreedHierarchyAncestors(5, branches) // [2, 1]
hierarchyAncestorsInAnyBranch(5, branches) // Map { 1 => "country", 2 => "region", 3 => "county", 4 => "county" }
```

## Gazetteer-Datenbanken erstellen

Die Build-Pipelines unter `@mailwoman/gazetteer/tools/*` werden über die [`mailwoman`](https://www.npmjs.com/package/mailwoman)-CLI bereitgestellt:

| Befehl                                | Zweck                                                                                                    |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `mailwoman gazetteer inspect sync`    | Who's On First-Daten-Repositories unter dem konfigurierten Stammverzeichnis klonen oder aktualisieren.   |
| `mailwoman gazetteer build admin`     | Verwaltungsdaten aus WOF, Overture und GeoNames einlesen, anreichern, indizieren und überprüfen.         |
| `mailwoman gazetteer build candidate` | Die Kandidaten-Datenbank aus Verwaltungs- und Ergänzungsebenen erstellen.                                |
| `mailwoman gazetteer build fts`       | SQLite-Volltextsuchindizes erstellen.                                                                    |
| `mailwoman gazetteer build fst`       | Kompakte FST-v7-Endliche-Automaten-Namensindizes (vollständiges und schlankes Decoder-Format) erstellen. |
| `mailwoman gazetteer verify`          | Eine erstellte Gazetteer-Datenbank anhand von Manifest- und Strukturprüfungen verifizieren.              |

Setzen Sie `MAILWOMAN_DATA_ROOT`, um festzulegen, wo erstellte Datenbanken gespeichert werden.

## Datennachweis

Dieses Paket liefert ausschließlich Code aus. Erstellte Gazetteer-Datenbanken kombinieren vorgelagerte offene Datensätze wie Who's On First, GeoNames und Overture Maps, jeweils mit eigenen Lizenz- und Namensnennungspflichten, die im `layer_manifest` jeder Datenbank dokumentiert sind.

## Verwandte Pakete

- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) löst geparste Adressspannen gegen Gazetteer-Kandidaten auf.
- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) fragt SQLite-Ortsdatenbanken in Node.js ab.
- [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm) stellt das SQLite-Backend für Browser bereit.
- [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) liefert Länderreferenzdaten und Adresskonventionen.

## Lizenz

Doppelt lizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz entbindet von den AGPL-Quellcode-Weitergabepflichten — siehe [mailwoman.post/license](https://mailwoman.post/license).
