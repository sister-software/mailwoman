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
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-1d40bc?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# Nomenclátor candidato de Mailwoman: la parte Overture Divisions

Este conjunto de datos es la parte Overture Divisions del nomenclátor candidato de Mailwoman (`candidate.db`), ofrecida por separado bajo la [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/) conforme exige su sección 4.6.

© OpenStreetMap contributors, Overture Maps Foundation. La [página de atribución](https://docs.overturemaps.org/attribution/) de Overture asigna a su tema Divisions `License for theme: ODbL`.

## Cómo se relaciona con `candidate.db`

`candidate.db` es una base de datos colectiva (Collective Database) conforme a la sección 4.5(a) de ODbL 1.0. Esta parte es una base de datos independiente dentro de ella. Las demás filas provienen de Who's On First, GeoNames y las bases de datos de códigos postales, y conservan sus propios términos. El campo `layer_manifest.attribution` de cada nomenclátor publicado indica esta parte y la dirección de esta oferta.

La parte sigue siendo independiente porque ninguna fila fuera de ella depende de esta. La compilación del nomenclátor escribe cada división de Overture como su propia fila y no añade ningún nombre, identificador de Wikidata ni población a ningún registro de Who's On First. Cuando una división coincide con un lugar de Who's On First, la compilación registra el par en `overture_wof_match`. El elemento padre de una división puede ser un identificador de Who's On First. La fila de la división almacena esa referencia. La compilación del candidato lee la fila de una división únicamente para modificar la fila de otra división.

## Contenido

Una base de datos SQLite sellada por versión del nomenclátor, `candidate-overture-divisions-<version>.db`, con las definiciones de tablas propias del candidato:

| Tabla                | Filas que contiene                                                                                                                                                    |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `candidate`          | cada fila de nombre cuyo `spr_id` esté entre 8000000000000 y 8999999999999                                                                                            |
| `candidate_ancestor` | las filas de cierre de esos lugares. El padre de una fila puede ser un ID y nombre de Who's On First, por lo que ese ID padre remite a otro registro de la colección. |
| `candidate_interval` | las etiquetas de intervalo de esos lugares                                                                                                                            |
| `overture_wof_match` | el registro de Who's On First con el que se emparejó cada división y la evidencia (`country`, `wikidata`, `geonames` o `name`)                                        |
| `country_codes`      | los códigos a los que se decodifica `candidate.country_id`                                                                                                            |
| `placetype_codes`    | los tipos de lugar a los que se decodifica `candidate.placetype_id`                                                                                                   |
| `layer_manifest`     | la licencia de la parte, el crédito, el MD5 del candidato de origen, la versión de Overture y los recuentos de filas                                                  |

## Archivos publicados

| Archivo                                       | Versión del nomenclátor | Versión de Overture | Lugares distintos |                        Tamaño | SHA-256                                                            |
| --------------------------------------------- | ----------------------- | ------------------- | ----------------: | ----------------------------: | ------------------------------------------------------------------ |
| `candidate-overture-divisions-2026-12-01d.db` | `2026-12-01d`           | `2026-11-18.0`      |         1,023,252 | 482,066,432 bytes (459.7 MiB) | `3c70ad9014ea78ee02886aaff099be565c162f778dcc747da171859cb9a47435` |

Recuentos de filas en `candidate-overture-divisions-2026-12-01d.db` (origen `candidate-global-2026-12-01d.db`, MD5 `8e7e51980aaf1509395f3924af2cf054`): `candidate` 1,538,961, `candidate_ancestor` 5,813,064, `candidate_interval` 714,765, `overture_wof_match` 819,782, `country_codes` 255, `placetype_codes` 12. Los resúmenes de archivo y recuentos de tablas se reflejan en `MANIFEST.json`.

`mailwoman gazetteer build overture-part --candidate <candidate.db> --out <file> --release <overture release> --part-version <gazetteer version>` genera el archivo a partir de un candidato compilado.

## Licencia

Los datos de este conjunto de datos tienen licencia Open Database License 1.0. Mantenga esta licencia en los datos y en cualquier base de datos derivada de ellos, y acredite `© OpenStreetMap contributors, Overture Maps Foundation`.
