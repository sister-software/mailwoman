---
license: cc0-1.0
language:
  - en
  - fr
  - es
  - de
  - it
  - pt
  - ru
  - ja
  - zh
  - ar
task_categories:
  - token-classification
  - text-classification
tags:
  - address-parsing
  - geocoding
  - evaluation
  - benchmark
  - wikidata
  - mailwoman
pretty_name: Mailwoman Famous Places Evaluation Set (v0)
size_categories:
  - n<1K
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

# Jeu d'évaluation Mailwoman Famous Places (v0)

Un jeu de référence multilingue figé de 760 lignes regroupant des capitales souveraines, des monuments mondiaux et des sites naturels (parcs nationaux, cascades, canyons et geysers), chacun rédigé sous jusqu'à trois formes de surface : anglais nu (`en`), anglais avec le nom du pays (`en-country`) et écriture ou langue locale (`local`).

Ce jeu de données est l'export Parquet de `packages/mailwoman/tools/eval-harness/famous-places/famous-places.v0.jsonl` issu de [sister-software/mailwoman](https://github.com/sister-software/mailwoman).

- **Modèles évalués sur ce jeu** : [`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us) (`v12.0.0` obtient 668 sur 760 dans la tolérance, soit 87.9%)
- **Démo navigateur** : [`sister-software/mailwoman`](https://huggingface.co/spaces/sister-software/mailwoman)
- **Licence** : `CC0-1.0`

## Schéma

| Colonne            | Type                | Description                                                                                                                              |
| ------------------ | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `input`            | `string`            | Chaîne de requête brute transmise à l'analyseur ou au géocodeur                                                                          |
| `expected_tag`     | `string`            | Étiquette de composant principal (`locality` pour les capitales, `venue` pour les monuments et les sites naturels)                       |
| `expected_primary` | `string`            | Valeur attendue du composant principal                                                                                                   |
| `expected_country` | `string` (nullable) | Composant `country` attendu lorsque `form == "en-country"`                                                                               |
| `components_json`  | `string`            | Objet JSON canonique des composants attendus (`{"locality": ...}` ou `{"venue": ...}`)                                                   |
| `qid`              | `string`            | Identifiant d'entité Wikidata (par exemple `Q64`, `Q243`)                                                                                |
| `kind`             | `string`            | Groupe de sélection (`capital`, `landmark`, `national-park`, `waterfall`, `canyon`, `geyser`)                                            |
| `form`             | `string`            | Forme de surface (`en`, `en-country`, `local`)                                                                                           |
| `country`          | `string` (nullable) | Code pays ISO 3166-1 alpha-2                                                                                                             |
| `lat`              | `float64`           | Latitude `P625` Wikidata (WGS84)                                                                                                         |
| `lon`              | `float64`           | Longitude `P625` Wikidata (WGS84)                                                                                                        |
| `tolerance_m`      | `int64`             | Tolérance de distance d'évaluation en mètres (5,000 m pour les monuments, 15,000 m pour les capitales, 50,000 m pour les sites naturels) |

## Provenance et droits

Chaque entité, libellé multilingue (`rdfs:label`), code pays (`P297`) et coordonnée (`P625`) a été interrogé via le [Wikidata Query Service](https://query.wikidata.org/). Wikidata place ses données structurées dans le domaine public sous **CC0 1.0 Universal**. Les noms de pays courants en anglais pour la forme de surface `en-country` proviennent de la table des formes de pays ISO 3166-1 de Mailwoman. Aucune donnée issue d'OpenStreetMap, de GeoNames ou de sources d'adresses propriétaires n'entre dans ce jeu de données.

## Utilisation

```python
from datasets import load_dataset

ds = load_dataset("sister-software/mailwoman-famous-places", split="test")
print(len(ds), ds[0])
```
