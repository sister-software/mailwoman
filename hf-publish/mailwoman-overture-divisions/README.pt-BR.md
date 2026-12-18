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
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-1d40bc?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# Dicionário geográfico candidato do Mailwoman: a parte Overture Divisions

Este conjunto de dados é a parte Overture Divisions do dicionário geográfico candidato do Mailwoman (`candidate.db`), oferecida separadamente sob a [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/) conforme exigido por sua seção 4.6.

© OpenStreetMap contributors, Overture Maps Foundation. A [página de atribuição](https://docs.overturemaps.org/attribution/) da Overture indica `License for theme: ODbL` para o tema Divisions.

## Como se relaciona com `candidate.db`

`candidate.db` é um banco de dados coletivo (Collective Database) nos termos da seção 4.5(a) da ODbL 1.0. Esta parte é um banco de dados independente dentro dele. As demais linhas vêm do Who's On First, do GeoNames e dos bancos de códigos postais, mantendo seus próprios termos. O campo `layer_manifest.attribution` de cada dicionário geográfico publicado informa esta parte e o endereço desta oferta.

Esta parte permanece independente porque nenhuma linha fora dela depende dela. A compilação do dicionário geográfico grava cada divisão da Overture como sua própria linha e não adiciona nenhum nome, ID do Wikidata ou população a um registro do Who's On First. Quando uma divisão corresponde a um lugar do Who's On First, a compilação registra o par em `overture_wof_match`. O registro pai de uma divisão pode ser um ID do Who's On First. A linha da divisão armazena essa referência. A compilação do candidato lê a linha de uma divisão apenas para alterar a linha de outra divisão.

## Conteúdo

Um banco SQLite selado por versão do dicionário geográfico, `candidate-overture-divisions-<version>.db`, com as definições de tabela próprias do candidato:

| Tabela               | Linhas contidas                                                                                                                                                    |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `candidate`          | cada linha de nome cujo `spr_id` esteja entre 8000000000000 e 8999999999999                                                                                        |
| `candidate_ancestor` | as linhas de fechamento desses lugares. O pai de uma linha pode ser um ID e nome do Who's On First, de modo que esse ID pai se refere a outro registro na coleção. |
| `candidate_interval` | os rótulos de intervalo desses lugares                                                                                                                             |
| `overture_wof_match` | o registro do Who's On First ao qual cada divisão foi associada e a evidência (`country`, `wikidata`, `geonames` ou `name`)                                        |
| `country_codes`      | os códigos para os quais `candidate.country_id` é decodificado                                                                                                     |
| `placetype_codes`    | os tipos de lugar para os quais `candidate.placetype_id` é decodificado                                                                                            |
| `layer_manifest`     | a licença da parte, o crédito, o MD5 do candidato de origem, o lançamento da Overture e as contagens de linhas                                                     |

## Arquivos publicados

| Arquivo                                       | Versão do dicionário | Versão da Overture | Lugares distintos |                       Tamanho | SHA-256                                                            |
| --------------------------------------------- | -------------------- | ------------------ | ----------------: | ----------------------------: | ------------------------------------------------------------------ |
| `candidate-overture-divisions-2026-12-01d.db` | `2026-12-01d`        | `2026-11-18.0`     |         1,023,252 | 482,066,432 bytes (459.7 MiB) | `3c70ad9014ea78ee02886aaff099be565c162f778dcc747da171859cb9a47435` |

Contagens de linhas em `candidate-overture-divisions-2026-12-01d.db` (origem `candidate-global-2026-12-01d.db`, MD5 `8e7e51980aaf1509395f3924af2cf054`): `candidate` 1,538,961, `candidate_ancestor` 5,813,064, `candidate_interval` 714,765, `overture_wof_match` 819,782, `country_codes` 255, `placetype_codes` 12. Os resumos dos arquivos e as contagens de tabelas são espelhados em `MANIFEST.json`.

`mailwoman gazetteer build overture-part --candidate <candidate.db> --out <file> --release <overture release> --part-version <gazetteer version>` grava o arquivo a partir de um candidato compilado.

## Licença

Os dados neste conjunto de dados são licenciados sob a Open Database License 1.0. Mantenha esta licença nos dados e em qualquer banco de dados derivado deles, e dê crédito a `© OpenStreetMap contributors, Overture Maps Foundation`.
