---
license: agpl-3.0
language:
  - en
  - fr
  - de
  - es
  - it
  - pt
  - nl
  - pl
  - ru
  - ar
  - hi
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
  - webassembly
  - mailwoman
  - byte-cnn
  - crf
  - geocoding
datasets:
  - sister-software/mailwoman-osm-training-extract
metrics:
  - accuracy
  - f1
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

# Mailwoman — Analyseur neuronal d'adresses (v12.6.0)

Mailwoman est un analyseur d'adresses postales calibré et augmenté par recherche qui s'exécute dans Node.js via `onnxruntime-node`, ainsi que dans les navigateurs et Cloudflare Workers via le noyau Rust `wasm32-simd128` de Mailwoman (`neural-infer-simd.wasm`). La version `v12.6.0` (`v9.4.0-bytestem-global-v094-s42`, graine 42, étape 80,000) est le modèle global unifié à tronc byte-CNN multi-échelle entraîné sur les écritures latine, cyrillique, arabe et indienne ainsi que sur les sept corpus CJK (Japon, Corée du Sud, Taïwan et Chine). Il étend `v0.9.3-compact` avec des extraits reconstruits de registres d'Asie du Sud (`rendered-pk-register` et `rendered-bd-register`), le nouveau `rendered-vn-register` et `fragment-street-locality` couvrant 35 pays, tout en conservant le canal de désignateur de route à 2 dimensions (`route.rca1`), la supervision des résultats à cibles souples CC0 QRank, `street-type-lexicon-v4.json` et les binaires d'ancrage de codes postaux pour `de-de`, `es-es` et `it-it`. Il est distribué sur npm sous le nom `@mailwoman/neural-weights-en-us@12.6.0` (le graphe de poids global de base partagé par les surcouches locales de Mailwoman).

- **Démo en direct dans le navigateur (analyse seule)** : https://huggingface.co/spaces/sister-software/mailwoman
- **Géocodeur complet et carte** : https://earth.mailwoman.post
- **Documentation** : https://mailwoman.post/docs
- **Code source** : https://github.com/sister-software/mailwoman
- **Paquets npm** : [`mailwoman`](https://www.npmjs.com/package/mailwoman), [`@mailwoman/neural-weights-en-us`](https://www.npmjs.com/package/@mailwoman/neural-weights-en-us)
- **Licence** : `AGPL-3.0-only OR LicenseRef-Commercial` (voir la section [Licence](#licence) et [`LICENSE`](./LICENSE))

## Utilisation

### Node.js

```sh
npm install mailwoman @mailwoman/neural-weights-en-us
```

```js
import { AddressParser } from "mailwoman"

const parser = await AddressParser.create()
const result = await parser.parse("350 5th Ave, New York, NY 10118")
console.log(result.components)
```

### Navigateur (noyau Rust `wasm32-simd128`, chargement direct depuis Hugging Face)

```js
import { decodeAsJSON } from "@mailwoman/core/decoder"
import { loadNeuralClassifierFromURLs } from "@mailwoman/neural/web/loader"

const base = "https://huggingface.co/sister-software/mailwoman-en-us/resolve/main"
const { classifier, release } = await loadNeuralClassifierFromURLs({
	modelURL: `${base}/model.mwn1`,
	modelCardURL: `${base}/model-card.json`,
	postcodeBinaryURLs: [`${base}/postcode-us.bin`],
	postcodePrefixURLs: [`${base}/postcode-prefix-us.bin`],
	pairIndexURLs: [`${base}/pair-index-us.bin`],
	country: "US",
})

const tree = await classifier.parse("350 5th Ave, New York, NY 10118")
console.log(decodeAsJSON(tree))
await release()
```

Le chargeur lit `crf-transitions.json`, `semi-crf-transitions.json`, `anchor-lexicon-v1.json`, `country-surface-lexicon-v1.json`, `street-type-lexicon-v4.json` et `locality-surface-lexicon-v7.json` à côté de `model.onnx`.

## Détails du modèle

| Champ                 | Valeur                                                                                                                                                                                                                                                                                   |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Version de sortie     | `12.6.0` (`v9.4.0-bytestem-global-v094-s42`, seed 42, step 80,000)                                                                                                                                                                                                                       |
| Architecture          | Tronc byte-CNN multi-échelle (fenêtre 32, longueur max. 128) + encodeur RoPE/RelPos à 8 couches (`h=512`, `8H`, `ffn=1536`) + conditionnement SMEAR LoRA+FiLM à 10 familles en couche 2 + canal de désignateur de route à 2 dim (`route.rca1`)                                           |
| Têtes de sortie       | Tête BIO unifiée à 49 étiquettes, CRF à chaîne linéaire conjoint (`crf-transitions.json`, décodeur Viterbi par défaut), tête de segments semi-Markov (`semi-crf-transitions.json`, optionnelle), tête à 58 systèmes d'adresses et tête de résultats à 6 classes supervisée par CC0 QRank |
| Tokeniseur            | Aucun requis (`encoder: "byte-stem"` sur fenêtres d'unités de code UTF-8)                                                                                                                                                                                                                |
| Quantification        | ONNX int8 dynamique, opset 17                                                                                                                                                                                                                                                            |
| Taille Int8           | 22,989,408 octets (21.9 MiB)                                                                                                                                                                                                                                                             |
| Taille FP32           | 90,623,521 octets (86.4 MiB)                                                                                                                                                                                                                                                             |
| Int8 MD5              | `6ee0bf2f1be5ced46854522a35051d41`                                                                                                                                                                                                                                                       |
| Int8 SHA-256          | `fa1ed5327e8ebee8a9c2eacc171dd259570cd9d88b8baeabd09ce26bf4d9e54e`                                                                                                                                                                                                                       |
| Corpus d'entraînement | `v0.9.4-compact` (66,612,660 lignes provenant de 203 sources ; 194 sources et 247 pays admis tirés à l'époque 0), 80,000 étapes par lot de 512, planification cosinus, entraîné à partir de zéro                                                                                         |
| Provenance            | Exécution `mwrun_88596073f409adcce86edc52`, provenance `mwprov_f8578f98f7556153f456a6ee` (parent fp32 `mwprov_570fabbfa37f2bfec8148f63`), octroi `mtg_88553b5da439d4f8dc6c584a`                                                                                                          |

## Jeu d'étiquettes

Le modèle émet 49 étiquettes BIO (`O` plus `B-`/`I-` sur 24 composants) :

`country`, `region`, `locality`, `dependent_locality`, `postcode`, `subregion`, `cedex`, `venue`, `street`, `house_number`, `street_prefix`, `street_suffix`, `unit`, `po_box`, `intersection_a`, `intersection_b`, `prefecture`, `municipality`, `district`, `block`, `sub_block`, `building_number`, `building_name`, `locality_unit`.

## Évaluation

Toutes les mesures ci-dessous évaluent la version livrée `12.6.0` (int8) par rapport à la version publiée `12.2.0` (int8 byte-stem).

### Jeu de confirmation des exigences de version v24 (20,464 lignes vérifiées non vues)

- Certificat Lean 4 `mw-verify-verdict` vérifié (`outcome: pass`, 17 vérifications réussies sur 17, 0 échec, avec 10 lignes de chevauchement connu exclues)
- Analyse exacte à poids égal par pays sur les neuf pays objectifs (8,623 lignes vérifiées non vues) : **98.07%** (contre 98.07% en 12.2.0, −0.00 pp, IC Bonferroni à 95% [−0.39, +0.39], `pass`)
- Résultat de géocodage (8,623 lignes vérifiées non vues) : **85.95%** (contre 86.06% en 12.2.0, −0.11 pp, IC Bonferroni à 95% [−0.42, +0.19], `pass`)
- Analyse exacte globale sur les 20,464 lignes de confirmation vérifiées non vues : **99.19%** (20,299 / 20,464 contre 99.22% / 20,304 en 12.2.0, 19 corrigées et 24 dégradées)

| Vérification / Pays             | 12.2.0 → 12.6.0 | Lignes |
| ------------------------------- | --------------: | -----: |
| États-Unis (`country-US`)       |   96.5% → 96.5% |  1,000 |
| Italie (`country-IT`)           |   98.5% → 98.6% |  1,000 |
| Inde (`country-IN`)             |   92.4% → 93.2% |    632 |
| Espagne (`country-ES`)          |   95.6% → 94.7% |  1,000 |
| France (`country-FR`)           |   99.9% → 99.9% |  1,000 |
| Allemagne (`country-DE`)        |   99.9% → 99.9% |  1,000 |
| GB / AU                         | 100.0% → 100.0% |  2,000 |
| Nouvelle-Zélande (`country-NZ`) |   99.8% → 99.8% |    991 |
| PO Box / CEDEX                  | 99.90% → 99.90% |  4,000 |
| Venue + Unit                    | 99.60% → 99.49% |  1,762 |
| Country Token                   | 99.96% → 99.94% |  5,079 |
| Postal Unit                     | 99.90% → 100.0% |    956 |

### Batterie de promotion (`v9.0.0-base`) et batteries complémentaires

- Planchers réussis : **18 sur 18** (`fr.postcode` **99.9%** contre plancher de 98.8%, `us.micro` **90.0%**, `us.postcode` **98.1%**, `us.locality` **91.0%**, `us.region` **93.4%**, `us.street` **79.4%**)
- Banc d'essai d'adresses perturbées (`arena.perturb`, 403 lignes) : **88.0%**
- Noms de rues français isolés intacts (`fr.bare_street_intact`) : **100.0%**
- Banc d'essai des lieux célèbres ([`sister-software/mailwoman-famous-places`](https://huggingface.co/datasets/sister-software/mailwoman-famous-places), 760 requêtes) : **743 / 760** (97.76%, +2 corrections sur `Eldgjá` et `Астана`, 0 régression)
- Épreuve appariée de régression (`1,341` cas) : **1,117 / 1,341** (`1,023 / 1,085` comptabilisés et `94` suivis, net **+6** par rapport aux `1,111 / 1,341` de `12.2.0`)
- Panneaux cibles appariés Option 2 (`PK`, `VN`, `BD`, `S8_street_no_hn`, `n = 1,958`) : `<= 100 m` **53.06% → 55.06%** (`+70 / −31`), `<= 1 km` **74.16% → 77.17%** (`+98 / −39` ; `PK` Tier A1 `+5.50 pp`, `S8_street_no_hn` `+4.29 pp`), `<= 5 km` **82.38% → 84.32%**

## Limites connues

- **Pertes de confirmation v24 signalées par rapport à 12.2.0 (toutes dans les seuils enregistrés)** : l'analyse exacte `country-ES` passe de 95.60% à 94.70% (menée par `es-navarra` de 96.88% à 94.06% avec 9 régressions et 0 correction ; le géocodage `ES` passe de 92.60% à 92.70%), le géocodage sans indice `IN` passe de 80.54% à 79.11% (−1.42 pp sur 632 lignes, tandis que l'analyse exacte avec indice `IN` passe de 92.41% à 93.20%), `venue_unit` passe de 99.60% à 99.49% (3 corrigées / 5 dégradées sur 1,762 lignes) et `country_token` passe de 99.96% à 99.94% (0 corrigée / 1 dégradée sur 5,079 lignes).
- **Noms de rues isolés et homographes ville-région** : les chaînes courtes sans contexte telles que `Unter den Linden` ou `Zurich, Switzerland` peuvent permuter les étiquettes `street`/`locality`/`region`.
- **Adresses chinoises, japonaises et coréennes** : `12.6.0` analyse directement les adresses natives JP, KR, TW et CN sur le graphe unifié `byte-stem` sans nécessiter `@mailwoman/neural-weights-cjk`.

## Fichiers

| Fichier                                                          | Rôle                                                                                         |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `model.onnx`                                                     | Classifieur ONNX byte-stem à quantification dynamique int8                                   |
| `model-card.json`                                                | Fiche lisible par machine (`labels`, `requires`, `address_systems`, `outcomes`, `files_md5`) |
| `crf-transitions.json`                                           | Matrice de transition CRF linéaire pour le décodage Viterbi                                  |
| `semi-crf-transitions.json`                                      | Matrice de transition CRF semi-Markov pour le décodage optionnel par segments                |
| `grammar-families.json`                                          | Table des familles grammaticales pour le conditionnement SMEAR LoRA+FiLM                     |
| `anchor-lexicon-v1.json`                                         | Lexique d'alimentation souple des ancres du répertoire géographique                          |
| `country-surface-lexicon-v1.json`                                | Lexique d'alimentation souple des formes de surface des pays                                 |
| `street-type-lexicon-v4.json`                                    | Lexique d'indices de types de voies                                                          |
| `locality-surface-lexicon-v7.json`                               | Lexique d'indices des formes de surface des localités                                        |
| `postcode-us.bin`, `postcode-prefix-us.bin`, `pair-index-us.bin` | Binaires d'alimentation souple pour la recherche aux États-Unis                              |
| `LICENSE`                                                        | Mention complète de double licence et attributions des données d'entraînement                |
| `PROVENANCE.json`                                                | Empreintes d'artefacts, entrées d'attribution et lacunes consignées                          |

## Données d'entraînement et offre ODbL 1.0

Le corpus d'entraînement `v0.9.4-compact` combine des registres nationaux ouverts d'adresses, des sous-ensembles OpenAddresses, la BAN (Licence Ouverte 2.0), OS Open Names (OGL-UK-3.0), TIGER/Line (domaine public américain), Who's On First, Overture Maps, des registres publics japonais, coréens et taïwanais d'adresses et d'entreprises (`overture-jp`, `houjin-jp`, `juso-kr`, `localdata-kr`, `overture-tw`, `gcis-tw`), des motifs d'unités organisationnelles chinoises (`coarse-placer-cn-units`), des extraits reconstruits de registres d'Asie du Sud et du Sud-Est (`rendered-pk-register`, `rendered-bd-register`, `rendered-vn-register`), `fragment-street-locality` sur 35 pays et des extraits OpenStreetMap. Les attributions complètes par source figurent dans [`LICENSE`](./LICENSE) et [`PROVENANCE.json`](./PROVENANCE.json).

- **Attribution OpenStreetMap** : © OpenStreetMap contributors, sous licence [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
- **Offre ODbL 1.0 section 4.6(a)** : les extraits d'entraînement dérivés d'OpenStreetMap sont publiés au format Parquet lisible par machine sur [`sister-software/mailwoman-osm-training-extract`](https://huggingface.co/datasets/sister-software/mailwoman-osm-training-extract).

## Licence

Ce modèle est sous double licence **`AGPL-3.0-only OR LicenseRef-Commercial`**. Les métadonnées YAML de Hugging Face n'acceptent qu'un seul identifiant de licence principal (`license: agpl-3.0`) ; l'option de licence commerciale accordée par Nirrius LLC (d/b/a Sister Software) s'applique telle qu'indiquée dans [`LICENSE`](./LICENSE).

- Conditions open source : https://github.com/sister-software/mailwoman/blob/main/LICENSE.md
- Conditions commerciales : https://mailwoman.post/license/terms/commercial-2027-01

Les attributions des données d'entraînement tierces et les obligations ODbL restent régies par leurs licences respectives dans les deux branches.

## Citation

```bibtex
@software{mailwoman2026,
  title = {Mailwoman: Neural Address Parser},
  author = {Ellis, Teffen and contributors},
  year = {2026},
  version = {12.6.0},
  url = {https://github.com/sister-software/mailwoman},
  license = {AGPL-3.0-only OR LicenseRef-Commercial}
}
```
