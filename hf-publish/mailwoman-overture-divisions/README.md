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
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-1d40bc?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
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

# Mailwoman candidate gazetteer: the Overture Divisions part

This dataset is the Overture Divisions part of the Mailwoman candidate gazetteer (`candidate.db`), offered by
itself under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/) as its section 4.6
requires.

© OpenStreetMap contributors, Overture Maps Foundation. Overture's [attribution
page](https://docs.overturemaps.org/attribution/) gives its Divisions theme `License for theme: ODbL`.

## How it relates to `candidate.db`

`candidate.db` is a Collective Database under ODbL 1.0 section 4.5(a). This part is one independent database
inside it. The other rows come from Who's On First, GeoNames and the postcode databases, and they keep their own
terms. Each published gazetteer's `layer_manifest.attribution` states this part and this offer's address.

The part stays independent because no row outside it depends on it. The gazetteer build writes every Overture
division as its own row and adds no name, Wikidata id or population to a Who's On First record. When a division
matches a Who's On First place, the build records the pair in `overture_wof_match`. A division's parent may be a Who's On First id.
The division's row stores that reference. The candidate build reads a division's row only to change
another division's row.

## Contents

One sealed SQLite database per gazetteer version, `candidate-overture-divisions-<version>.db`, with the
candidate's own table definitions:

| Table                | Rows it holds                                                                                                                                       |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `candidate`          | every name row whose `spr_id` is 8000000000000 to 8999999999999                                                                                     |
| `candidate_ancestor` | the closure rows of those places. A row's parent may be a Who's On First id and name, so that parent ID refers to another record in the collection. |
| `candidate_interval` | the interval labels of those places                                                                                                                 |
| `overture_wof_match` | the Who's On First record each division was matched to, and the evidence (`country`, `wikidata`, `geonames` or `name`)                              |
| `country_codes`      | the codes `candidate.country_id` decodes to                                                                                                         |
| `placetype_codes`    | the placetypes `candidate.placetype_id` decodes to                                                                                                  |
| `layer_manifest`     | the part's license, credit, source candidate md5, Overture release and row counts                                                                   |

## Published files

| File                                          | Gazetteer version | Overture release | Distinct places |                          Size | SHA-256                                                            |
| --------------------------------------------- | ----------------- | ---------------- | --------------: | ----------------------------: | ------------------------------------------------------------------ |
| `candidate-overture-divisions-2026-12-01d.db` | `2026-12-01d`     | `2026-11-18.0`   |       1,023,252 | 482,066,432 bytes (459.7 MiB) | `3c70ad9014ea78ee02886aaff099be565c162f778dcc747da171859cb9a47435` |

Row counts in `candidate-overture-divisions-2026-12-01d.db` (source `candidate-global-2026-12-01d.db`, MD5 `8e7e51980aaf1509395f3924af2cf054`): `candidate` 1,538,961, `candidate_ancestor` 5,813,064, `candidate_interval` 714,765, `overture_wof_match` 819,782, `country_codes` 255, `placetype_codes` 12. File digests and table counts are mirrored in `MANIFEST.json`.

`mailwoman gazetteer build overture-part --candidate <candidate.db> --out <file> --release <overture release>
--part-version <gazetteer version>` writes the file from a built candidate.

## License

The data in this dataset is licensed under the Open Database License 1.0. Keep this license on the data and on
any database derived from it, and credit `© OpenStreetMap contributors, Overture Maps Foundation`.
