---
license: agpl-3.0
language:
  - ja
  - ko
  - zh
library_name: onnxruntime
pipeline_tag: token-classification
tags:
  - address-parsing
  - ner
  - token-classification
  - sequence-tagging
  - onnx
  - mailwoman
  - japanese
  - korean
  - chinese
  - geocoding
metrics:
  - accuracy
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

# Mailwoman — Analyseur neuronal d'adresses (CJK : japonais, coréen et chinois)

Le membre orienté caractères de la famille de modèles Mailwoman : un graphe ONNX (`v0.0.3`, `v8-cjk-regs` étape 8,000), un vocabulaire figé de 4,451 caractères et une tête BIO à 49 étiquettes pour les adresses japonaises, coréennes, taïwanaises et chinoises. Il est publié sur npm sous `@mailwoman/neural-weights-cjk` (en phase avec `mailwoman@12.0.0`) et s'exécute sous Node.js avec `@mailwoman/neural` (`onnxruntime-node`). Pour l'inférence dans le navigateur couvrant les écritures latine, cyrillique, arabe, indiques et CJK dans un seul modèle, utilisez le modèle mondial unifié à tronc d'octets (`sister-software/mailwoman-en-us` `model.mwn1`) avec `WebNeuralWASMRunner`.

- **Démo navigateur en direct (analyse uniquement)** : https://huggingface.co/spaces/sister-software/mailwoman
- **Géocodeur complet et carte** : https://earth.mailwoman.post
- **Documentation** : https://mailwoman.post/docs
- **Code source** : https://github.com/sister-software/mailwoman
- **Modèle compagnon latin et mondial** : [`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us)
- **Licence** : `AGPL-3.0-only OR LicenseRef-Commercial` (voir [`LICENSE`](./LICENSE))

## Utilisation

### Node.js

```sh
npm install mailwoman @mailwoman/neural-weights-cjk
```

```js
import { NeuralAddressClassifier } from "@mailwoman/neural"

const classifier = await NeuralAddressClassifier.loadFromWeights({ locale: "ja-JP" })
await classifier.parseJSON("東京都千代田区丸の内1丁目9-1")
// { prefecture: "東京都", municipality: "千代田区", district: "丸の内", block: "1丁目", house_number: "9-1" }
```

Il n'y a pas de tokeniseur SentencePiece : l'encodeur émet une unité par point de code Unicode avec une fenêtre contextuelle de ±3 caractères sur `char-vocab.json`. Les entrées du graphe sont `char_ids` (`int64`, `batch × sequence × 7`) et `attention_mask` (`int64`, `batch × sequence`), et la sortie est `logits` (`batch × sequence × 49`).

## Détails du modèle

| Champ                | Valeur                                                                            |
| -------------------- | --------------------------------------------------------------------------------- |
| Version de la fiche  | `0.0.3` (`v8-cjk-regs`, seed 42, étape 8,000, livré dans npm `12.0.0`)            |
| Architecture         | Encodeur Transformer (`h=384`, 4L, 6H, `ffn=1536`), plongement de caractères 64-d |
| Paramètres           | 7,551,857                                                                         |
| Vocabulaire          | 4,451 caractères (`<pad>` 0, `<unk>` 1, ordre par point de code)                  |
| Unités max.          | 96                                                                                |
| Étiquettes de sortie | 49 (1 `O` + 24 étiquettes BIO × 2), jeu d'étiquettes `stage3-cjk`                 |
| Précision            | fp32 (31,201,690 octets / 29.8 MiB)                                               |
| MD5 du modèle        | `a876d99a1ce90faf1b3be5ab17ada97b`                                                |
| MD5 du vocabulaire   | `0fa613bcf93677f129e08f993bdf02c2`                                                |
| Opset ONNX           | 18                                                                                |

Le jeu d'étiquettes étend les étiquettes latines `stage3` avec les niveaux japonais (`prefecture`, `municipality`, `district`, `block`, `sub_block`, `building_number`, `building_name`) et l'échelle organisationnelle chinoise (`locality_unit`).

## Entraînement et évaluation

Entraîné de zéro (`v8-cjk-regs`, seed 42, 8,000 étapes, batch 256, bf16, cosine) sur 2,000,000 lignes japonaises issues des adresses Overture Maps dans cinq registres (forme postale, chōme en chiffres arabes, numéro compact replié, forme avec désignateur et lecture kana de la municipalité), 2,000,000 lignes coréennes issues du registre national des adresses par nom de voie (주소DB) dans sept registres (officiel, avec nom d'immeuble, sans 동, code postal en tête, région abrégée, sans espaces et forme par numéro de parcelle), 2,000,000 lignes taïwanaises issues des adresses Overture Maps dans cinq registres (officiel, sans 村里, espacé, sans 縣市, avec unité d'étage), 1,666,000 adresses d'entreprises typées issues de trois registres publics (permis coréens, sociétés taïwanaises, numéros d'entreprises japonais) alignées sur chaque registre avant l'entraînement, et 126 lignes chinoises d'unités organisationnelles. Les adresses coréennes et taïwanaises réutilisent les étiquettes BIO existantes : 시/도 et 縣市 correspondent à `region`, 시군구 et 鄉鎮市區 à `subregion`, 읍면동/리 et 村里 à `dependent_locality`, les noms de routes ou de rues à `street`, les numéros de bâtiment ou de maison à `house_number` et les étages ou sous-numéros à `unit`.

| Tableau d'évaluation                                                                                       |                      Résultat |
| ---------------------------------------------------------------------------------------------------------- | ----------------------------: |
| Tableau japonais (20,000 lignes, 82 municipalités réservées) : acceptabilité registre natif à 15 km        |                        0.9954 |
| Correspondance exacte par étiquette (japonais) : prefecture / municipality / district / house_number       | 1.000 / 0.997 / 0.989 / 0.990 |
| Tableau coréen (20,000 lignes, 26 시군구 réservés) : region / subregion / dependent_locality exact         |         1.000 / 0.998 / 0.998 |
| Tableau coréen : street / house_number / postcode exact                                                    |         0.999 / 1.000 / 1.000 |
| Tableau taïwanais (20,000 lignes, 28 鄉鎮市區 réservés) : region / subregion / street / house_number       | 1.000 / 1.000 / 0.999 / 0.999 |
| Tableau du registre d'entreprises japonais (3,193 lignes typées) : district / building_name / house_number |         0.983 / 0.988 / 0.984 |
| Tableau du registre des permis coréen (3,522 lignes typées) : dependent_locality / house_number / venue    |         0.999 / 0.999 / 0.973 |
| Tableau chinois (14 lignes) : correspondance exacte de segment `locality_unit`                             |                         13/14 |

Le sous-ensemble chinois est une couche limitée par le volume disponible (126 lignes étiquetées au total). Ce chiffre est communiqué en tant que mesure observée et non comme un benchmark général. Les rapports d'évaluation sont conservés dans le dépôt sous `docs/records/evals/`.

## Fichiers

| Fichier           | Rôle                                                           |
| ----------------- | -------------------------------------------------------------- |
| `model.onnx`      | Graphe classificateur derrière `char_ids` et `attention_mask`  |
| `char-vocab.json` | Vocabulaire figé de 4,451 caractères                           |
| `model-card.json` | Fiche lisible par machine consommée par le runtime             |
| `LICENSE`         | Mention complète de double licence                             |
| `PROVENANCE.json` | Empreintes d'artefacts et attribution d'entraînement consignée |

## Attribution

Japanese address data © Overture Maps Foundation contributors (Addresses theme, under upstream register terms); administrative names from Who's On First. Japanese corporate-number register from 国税庁 法人番号公表サイト (National Tax Agency, Corporate Number Publication Site); the three published fields are free for anyone to use under the site's 利用規約.

Korean road-name address data (주소DB) from 행정안전부 (Ministry of the Interior and Safety), 도로명주소 (juso.go.kr), under 공공누리 제1유형 (KOGL Type 1). That license requires attribution and permits commercial use, derivatives, and redistribution. Korean permit registry from 행정안전부, 지방행정인허가데이터 (localdata.go.kr), 이용허락범위 제한 없음.

Taiwanese address data © Overture Maps Foundation contributors (Addresses theme, Overture release 2026-06-17.0), from OpenAddresses under the 政府資料開放授權條款－第1版 (Open Government Data License, Taiwan, v1.0). That license requires this attribution:

- New Taipei City Government Civil Affairs Bureau
- Taichung City Government Civil Affairs Bureau
- Kaohsiung City Government Civil Affairs Bureau
- Taipei City Government Civil Affairs Bureau
- Taoyuan City Government Civil Affairs Bureau
- Tainan City Government Civil Affairs Bureau
- Changhua County Government Civil Affairs Office
- Pingtung County Government
- Yunlin County Government
- Hsinchu County Civil Affairs Office
- Miaoli Civil Affairs Office
- Hsinchu City Civil Affairs Office
- Keelung City Government Civil Affairs Bureau
- Penghu County Government
- Kinmen County Civil Affairs Office

Taiwanese company register from 經濟部商業發展署 (Ministry of Economic Affairs, Administration for Commerce Development) under the same license.

## Licence

Ce modèle est distribué sous double licence **`AGPL-3.0-only OR LicenseRef-Commercial`**. Les métadonnées YAML de Hugging Face n'acceptent qu'un seul identifiant de licence principal (`license: agpl-3.0`) ; l'option de licence commerciale accordée par Nirrius LLC (d/b/a Sister Software) s'applique telle qu'énoncée dans [`LICENSE`](./LICENSE).

- Conditions open source : https://github.com/sister-software/mailwoman/blob/main/LICENSE.md
- Conditions commerciales : https://mailwoman.post/license/terms/commercial-2027-01
