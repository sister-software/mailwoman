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
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-1d40bc?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# Repertorio geografico candidato Mailwoman: la parte Overture Divisions

Questo dataset è la parte Overture Divisions del repertorio geografico candidato Mailwoman (`candidate.db`), offerta separatamente con licenza [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/) come richiesto dalla sezione 4.6.

© OpenStreetMap contributors, Overture Maps Foundation. La [pagina di attribuzione](https://docs.overturemaps.org/attribution/) di Overture assegna al tema Divisions `License for theme: ODbL`.

## Relazione con `candidate.db`

`candidate.db` è un database collettivo (Collective Database) ai sensi della sezione 4.5(a) di ODbL 1.0. Questa parte è un database indipendente al suo interno. Le altre righe provengono da Who's On First, GeoNames e dai database dei codici postali, e mantengono i rispettivi termini. Il campo `layer_manifest.attribution` di ogni repertorio pubblicato indica questa parte e l'indirizzo di questa offerta.

La parte rimane indipendente perché nessuna riga al di fuori di essa dipende da essa. La compilazione del repertorio scrive ogni divisione Overture come riga a sé e non aggiunge alcun nome, ID Wikidata o popolazione a un record Who's On First. Quando una divisione corrisponde a un luogo Who's On First, la compilazione registra la coppia in `overture_wof_match`. Il genitore di una divisione può essere un ID Who's On First. La riga della divisione memorizza tale riferimento. La compilazione del candidato legge la riga di una divisione solo per modificare la riga di un'altra divisione.

## Contenuti

Un database SQLite sigillato per versione del repertorio geografico, `candidate-overture-divisions-<version>.db`, con le definizioni di tabella proprie del candidato:

| Tabella              | Righe contenute                                                                                                                                                        |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `candidate`          | ogni riga di nome con `spr_id` compreso tra 8000000000000 e 8999999999999                                                                                              |
| `candidate_ancestor` | le righe di chiusura di quei luoghi. Il genitore di una riga può essere un ID e nome Who's On First, quindi tale ID genitore rimanda a un altro record della raccolta. |
| `candidate_interval` | le etichette di intervallo di quei luoghi                                                                                                                              |
| `overture_wof_match` | il record Who's On First a cui ciascuna divisione è stata abbinata e l'evidenza (`country`, `wikidata`, `geonames` o `name`)                                           |
| `country_codes`      | i codici in cui viene decodificato `candidate.country_id`                                                                                                              |
| `placetype_codes`    | i tipi di luogo in cui viene decodificato `candidate.placetype_id`                                                                                                     |
| `layer_manifest`     | la licenza della parte, il credito, l'MD5 del candidato sorgente, la release Overture e i conteggi delle righe                                                         |

## File pubblicati

| File                                          | Versione repertorio | Release Overture | Luoghi distinti |                    Dimensione | SHA-256                                                            |
| --------------------------------------------- | ------------------- | ---------------- | --------------: | ----------------------------: | ------------------------------------------------------------------ |
| `candidate-overture-divisions-2026-12-01d.db` | `2026-12-01d`       | `2026-11-18.0`   |       1,023,252 | 482,066,432 bytes (459.7 MiB) | `3c70ad9014ea78ee02886aaff099be565c162f778dcc747da171859cb9a47435` |

Conteggi delle righe in `candidate-overture-divisions-2026-12-01d.db` (sorgente `candidate-global-2026-12-01d.db`, MD5 `8e7e51980aaf1509395f3924af2cf054`): `candidate` 1,538,961, `candidate_ancestor` 5,813,064, `candidate_interval` 714,765, `overture_wof_match` 819,782, `country_codes` 255, `placetype_codes` 12. I digest dei file e i conteggi delle tabelle sono replicati in `MANIFEST.json`.

`mailwoman gazetteer build overture-part --candidate <candidate.db> --out <file> --release <overture release> --part-version <gazetteer version>` genera il file a partire da un candidato compilato.

## Licenza

I dati di questo dataset sono concessi in licenza ai sensi della Open Database License 1.0. Mantieni questa licenza sui dati e su qualsiasi database da essi derivato e cita `© OpenStreetMap contributors, Overture Maps Foundation`.
