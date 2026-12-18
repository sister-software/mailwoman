---
license: cc-by-4.0
language:
  - en
  - fr
  - de
  - ja
  - ko
  - zh
task_categories:
  - token-classification
  - text-classification
tags:
  - gazetteer
  - address-parsing
  - whosonfirst
  - wof
  - mailwoman
  - multi-script
pretty_name: Mailwoman WOF Gazetteer
size_categories:
  - 1M<n<10M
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

# Répertoire géographique WOF Mailwoman

Répertoire géographique multi-locales des hiérarchies administratives pour l'analyse d'adresses, dérivé de [Who's On First](https://whosonfirst.org/). Fournit une base de données SQLite unifiée ainsi que sept binaires FST (transducteurs à états finis) par locale pour des recherches rapides en mémoire.

- **Code source** : https://github.com/sister-software/mailwoman
- **Pipeline de construction** : [Note de conception WAL + Freeze](https://github.com/sister-software/mailwoman/blob/main/docs/articles/reviews/2026-05-28-sqlite-wal-strategy.md)
- **Licence** : CC-BY-4.0 (héritée de WOF en amont)

## Contenu

### `admin-global-priority.db` (1.09 GB)

Base de données SQLite unifiée pour 7 pays prioritaires. Le schéma reprend la distribution officielle WOF de geocode.earth pour une compatibilité directe.

| Table                                       | Lignes     |
| ------------------------------------------- | ---------- |
| `spr` (enregistrements de lieu unique)      | 1,288,749  |
| `names` (variantes multilingues)            | 10,233,886 |
| `concordances` (identifiants inter-sources) | 2,156,440  |
| `place_population`                          | 220,469    |

Pays : US (449K lieux), CN (680K), FR (231K), DE (189K), GB (73K), JP (63K), KR (54K).

### `fst/fst-{locale}.bin` — répertoires FST par locale

Répertoires FST préconstruits servant de probabilités a priori d'émission de Viterbi dans le classifieur neuronal [mailwoman](https://huggingface.co/sister-software/mailwoman-en-us). Chaque FST est construit depuis la base SQLite globale avec les variantes de noms dans toutes les langues (CJK, cyrillique, arabe et thaï pris en charge).

| Locale | Fichier         | Taille  | États | Lieux |
| ------ | --------------- | ------- | ----- | ----- |
| en-US  | `fst-en-us.bin` | 20.9 MB | 160K  | 449K  |
| en-GB  | `fst-en-gb.bin` | 3.7 MB  | 33K   | 73K   |
| fr-FR  | `fst-fr-fr.bin` | 10.2 MB | 72K   | 231K  |
| ja-JP  | `fst-ja-jp.bin` | 13.0 MB | 116K  | 63K   |
| ko-KR  | `fst-ko-kr.bin` | 7.1 MB  | 55K   | 54K   |
| zh-CN  | `fst-zh-cn.bin` | 92.5 MB | 589K  | 680K  |
| de-DE  | `fst-de-de.bin` | 8.1 MB  | 70K   | 189K  |

Format binaire : V4 (compteurs u32 d'arêtes/lieux par état). Décodeur : `@mailwoman/resolver-wof-sqlite/fst-serialize`.

## Prise en charge multi-écritures

La normalisation des jetons utilise des échappements de propriétés Unicode (`/[\p{P}\p{S}]/gu`) plutôt que des motifs limités à l'ASCII. Les requêtes CJK fonctionnent :

| Requête | Meilleure correspondance       |
| ------- | ------------------------------ |
| 東京    | region Tokyo (importance 0.98) |
| 北京    | region Beijing (1.00)          |
| 서울    | region Seoul (0.95)            |
| 大阪    | region Osaka (0.94)            |
| パリ    | region Paris (0.79)            |
| москва  | locality Moscow                |

## Provenance de la construction

| Champ                    | Valeur                                                                                         |
| ------------------------ | ---------------------------------------------------------------------------------------------- |
| Source                   | Dépôts administratifs Who's On First (clonés via `gh repo list whosonfirst-data --limit 1000`) |
| Script de construction   | `scripts/build-unified-wof.ts`                                                                 |
| Pipeline de construction | WAL → checkpoint → DELETE → ANALYZE → VACUUM INTO                                              |
| Fichiers GeoJSON traités | 1,743,963 (géométries alternatives exclues)                                                    |
| Temps de construction    | 185s sur un seul poste de travail                                                              |

## Utilisation (JavaScript)

```js
import { readFile } from "node:fs/promises"

import { deserializeFst } from "@mailwoman/resolver-wof-sqlite/fst-serialize"

const buf = await readFile("./fst-en-us.bin")
const matcher = deserializeFst(buf)
const result = matcher.query("new york")
// → { accepting: [{ placetype: "region", name: "New York", importance: 1.0 }, ...] }
```

## Utilisation (SQLite direct)

```sql
SELECT s.name, s.placetype, s.latitude, s.longitude
FROM spr s
JOIN names n ON n.id = s.id
WHERE n.language = 'jpn' AND n.name = '東京'
LIMIT 5;
```

## Mises à jour

Reconstruit périodiquement au fil des évolutions de WOF en amont. Les versions étiquetées consignent les empreintes de commit des dépôts sources au moment de la construction.

## Licence

CC-BY-4.0. En cas de redistribution, attribuez Who's On First et ajoutez un lien vers https://whosonfirst.org/.
