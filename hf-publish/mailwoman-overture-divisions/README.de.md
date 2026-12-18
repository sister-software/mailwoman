---
license: odbl
tags:
  - gazetteer
  - overture-maps
  - openstreetmap
  - mailwoman
pretty_name: Mailwoman candidate gazetteer, Overture Divisions part
---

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

# Mailwoman Kandidaten-Gazetteer: der Overture-Divisions-Teil

Dieser Datensatz ist der Overture-Divisions-Teil des Mailwoman-Kandidaten-Gazetteers (`candidate.db`), eigenständig bereitgestellt unter der [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/), wie es Abschnitt 4.6 verlangt.

© OpenStreetMap contributors, Overture Maps Foundation. Overtures [Attributionsseite](https://docs.overturemaps.org/attribution/) weist dem Thema Divisions `License for theme: ODbL` zu.

## Beziehung zu `candidate.db`

`candidate.db` ist eine Sammeldatenbank (Collective Database) im Sinne von ODbL 1.0 Abschnitt 4.5(a). Dieser Teil ist eine eigenständige Datenbank darin. Die übrigen Zeilen stammen aus Who's On First, GeoNames und den Postleitzahlendatenbanken und behalten ihre eigenen Bedingungen. Das Feld `layer_manifest.attribution` jedes veröffentlichten Gazetteers nennt diesen Teil sowie die Adresse dieses Angebots.

Dieser Teil bleibt eigenständig, weil keine Zeile außerhalb davon von ihm abhängt. Der Gazetteer-Build schreibt jede Overture-Division als eigene Zeile und fügt keinem Who's-On-First-Datensatz einen Namen, eine Wikidata-ID oder eine Einwohnerzahl hinzu. Wenn eine Division einem Who's-On-First-Ort entspricht, verzeichnet der Build das Paar in `overture_wof_match`. Der übergeordnete Eintrag einer Division kann eine Who's-On-First-ID sein. Die Zeile der Division speichert diesen Verweis. Der Kandidaten-Build liest eine Divisions-Zeile nur, um eine andere Divisions-Zeile zu ändern.

## Inhalt

Eine versiegelte SQLite-Datenbank pro Gazetteer-Version, `candidate-overture-divisions-<version>.db`, mit den eigenen Tabellendefinitionen von `candidate`:

| Tabelle              | Enthaltene Zeilen                                                                                                                                                                                                 |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `candidate`          | jede Namenszeile mit einer `spr_id` von 8000000000000 bis 8999999999999                                                                                                                                           |
| `candidate_ancestor` | die Abschlusszeilen (Closure-Zeilen) dieser Orte. Der übergeordnete Eintrag einer Zeile kann eine Who's-On-First-ID samt Namen sein, sodass diese Eltern-ID auf einen anderen Datensatz in der Sammlung verweist. |
| `candidate_interval` | die Intervallbezeichnungen dieser Orte                                                                                                                                                                            |
| `overture_wof_match` | der Who's-On-First-Datensatz, dem jede Division zugeordnet wurde, samt Nachweis (`country`, `wikidata`, `geonames` oder `name`)                                                                                   |
| `country_codes`      | die Codes, in die `candidate.country_id` dekodiert wird                                                                                                                                                           |
| `placetype_codes`    | die Ortstypen, in die `candidate.placetype_id` dekodiert wird                                                                                                                                                     |
| `layer_manifest`     | Lizenz, Nennung, MD5 der Quell-Kandidatendatei, Overture-Release und Zeilenzahlen dieses Teils                                                                                                                    |

## Veröffentlichte Dateien

| Datei                                         | Gazetteer-Version | Overture-Release | Verschiedene Orte |                         Größe | SHA-256                                                            |
| --------------------------------------------- | ----------------- | ---------------- | ----------------: | ----------------------------: | ------------------------------------------------------------------ |
| `candidate-overture-divisions-2026-12-01d.db` | `2026-12-01d`     | `2026-11-18.0`   |         1,023,252 | 482,066,432 bytes (459.7 MiB) | `3c70ad9014ea78ee02886aaff099be565c162f778dcc747da171859cb9a47435` |

Zeilenzahlen in `candidate-overture-divisions-2026-12-01d.db` (Quelle `candidate-global-2026-12-01d.db`, MD5 `8e7e51980aaf1509395f3924af2cf054`): `candidate` 1,538,961, `candidate_ancestor` 5,813,064, `candidate_interval` 714,765, `overture_wof_match` 819,782, `country_codes` 255, `placetype_codes` 12. Datei-Prüfsummen und Tabellenzahlen sind in `MANIFEST.json` gespiegelt.

`mailwoman gazetteer build overture-part --candidate <candidate.db> --out <file> --release <overture release> --part-version <gazetteer version>` erzeugt die Datei aus einer gebauten Kandidatendatenbank.

## Lizenz

Die Daten in diesem Datensatz stehen unter der Open Database License 1.0. Behalten Sie diese Lizenz für die Daten sowie für jede daraus abgeleitete Datenbank bei und nennen Sie `© OpenStreetMap contributors, Overture Maps Foundation`.
