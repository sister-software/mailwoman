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
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-1d40bc?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# Répertoire géographique candidat Mailwoman : la partie Overture Divisions

Ce jeu de données constitue la partie Overture Divisions du répertoire géographique candidat Mailwoman (`candidate.db`), proposée séparément sous la licence [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/) comme l'exige sa section 4.6.

© OpenStreetMap contributors, Overture Maps Foundation. La [page d'attribution](https://docs.overturemaps.org/attribution/) d'Overture indique `License for theme: ODbL` pour son thème Divisions.

## Relation avec `candidate.db`

`candidate.db` est une base de données collective (Collective Database) au sens de la section 4.5(a) d'ODbL 1.0. Cette partie y constitue une base de données indépendante. Les autres lignes proviennent de Who's On First, de GeoNames et des bases de codes postaux, et conservent leurs propres conditions. Le champ `layer_manifest.attribution` de chaque répertoire publié mentionne cette partie ainsi que l'adresse de cette offre.

Cette partie demeure indépendante car aucune ligne extérieure ne dépend d'elle. La construction du répertoire inscrit chaque division Overture dans sa propre ligne et n'ajoute aucun nom, identifiant Wikidata ni population à un enregistrement Who's On First. Lorsqu'une division correspond à un lieu Who's On First, la construction enregistre la paire dans `overture_wof_match`. Le parent d'une division peut être un identifiant Who's On First. La ligne de la division stocke cette référence. La construction du candidat ne lit une ligne de division que pour modifier une autre ligne de division.

## Contenu

Une base SQLite scellée par version du répertoire géographique, `candidate-overture-divisions-<version>.db`, avec les propres définitions de tables du candidat :

| Table                | Lignes qu'elle contient                                                                                                                                                                                |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `candidate`          | chaque ligne de nom dont le `spr_id` est compris entre 8000000000000 et 8999999999999                                                                                                                  |
| `candidate_ancestor` | les lignes de fermeture de ces lieux. Le parent d'une ligne peut être un identifiant et un nom Who's On First, de sorte que cet identifiant parent renvoie à un autre enregistrement de la collection. |
| `candidate_interval` | les étiquettes d'intervalle de ces lieux                                                                                                                                                               |
| `overture_wof_match` | l'enregistrement Who's On First associé à chaque division et la preuve correspondante (`country`, `wikidata`, `geonames` ou `name`)                                                                    |
| `country_codes`      | les codes vers lesquels `candidate.country_id` est décodé                                                                                                                                              |
| `placetype_codes`    | les types de lieu vers lesquels `candidate.placetype_id` est décodé                                                                                                                                    |
| `layer_manifest`     | la licence de la partie, le crédit, le MD5 du candidat source, la version Overture et les nombres de lignes                                                                                            |

## Fichiers publiés

| Fichier                                       | Version du répertoire | Version Overture | Lieux distincts |                        Taille | SHA-256                                                            |
| --------------------------------------------- | --------------------- | ---------------- | --------------: | ----------------------------: | ------------------------------------------------------------------ |
| `candidate-overture-divisions-2026-12-01d.db` | `2026-12-01d`         | `2026-11-18.0`   |       1,023,252 | 482,066,432 bytes (459.7 MiB) | `3c70ad9014ea78ee02886aaff099be565c162f778dcc747da171859cb9a47435` |

Nombres de lignes dans `candidate-overture-divisions-2026-12-01d.db` (source `candidate-global-2026-12-01d.db`, MD5 `8e7e51980aaf1509395f3924af2cf054`) : `candidate` 1,538,961, `candidate_ancestor` 5,813,064, `candidate_interval` 714,765, `overture_wof_match` 819,782, `country_codes` 255, `placetype_codes` 12. Les empreintes de fichiers et les comptages par table sont reproduits dans `MANIFEST.json`.

`mailwoman gazetteer build overture-part --candidate <candidate.db> --out <file> --release <overture release> --part-version <gazetteer version>` écrit le fichier à partir d'un candidat construit.

## Licence

Les données de ce jeu de données sont publiées sous la licence Open Database License 1.0. Conservez cette licence sur les données et sur toute base de données qui en dérive, et mentionnez `© OpenStreetMap contributors, Overture Maps Foundation`.
