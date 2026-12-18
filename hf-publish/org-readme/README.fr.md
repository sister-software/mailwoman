---
title: Sister Software
emoji: 📬
colorFrom: blue
colorTo: indigo
sdk: static
pinned: false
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

# Sister Software

Sister Software conçoit [**Mailwoman**](https://github.com/sister-software/mailwoman), un analyseur neuronal d'adresses postales calibré et augmenté par recherche ainsi qu'un géocodeur open data qui s'exécute localement dans Node.js et directement dans les navigateurs via ONNX Runtime Web.

- **Carte interactive et géocodeur complet** : [earth.mailwoman.post](https://earth.mailwoman.post)
- **Démo d'analyse seule dans le navigateur sur Hugging Face** : [sister-software/mailwoman](https://huggingface.co/spaces/sister-software/mailwoman)
- **Documentation** : [mailwoman.post/docs](https://mailwoman.post/docs)
- **Code source** : [github.com/sister-software/mailwoman](https://github.com/sister-software/mailwoman)
- **npm** : [`mailwoman`](https://www.npmjs.com/package/mailwoman)

## Modèles

| Dépôt                                                                                       | Version                 | Architecture                                                               | Portée                                                          |
| ------------------------------------------------------------------------------------------- | ----------------------- | -------------------------------------------------------------------------- | --------------------------------------------------------------- |
| [`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us) | `v12.0.0`               | Byte-CNN stem + 8 couches RoPE/RelPos + CRF (21.9 MiB int8 ONNX)           | Adresses postales mondiales et en alphabet latin dans 143+ pays |
| [`sister-software/mailwoman-cjk`](https://huggingface.co/sister-software/mailwoman-cjk)     | `v0.0.3` (npm `12.0.0`) | Transformer à fenêtre de caractères (29.8 MiB fp32 ONNX, 4,451 caractères) | Adresses japonaises, coréennes, taïwanaises et chinoises        |

Les deux modèles sont sous double licence **`AGPL-3.0-only OR LicenseRef-Commercial`**. Les licences commerciales sont accordées par Nirrius LLC (d/b/a Sister Software) à l'adresse [mailwoman.post/license/terms/commercial-2027-01](https://mailwoman.post/license/terms/commercial-2027-01).

## Jeux de données ouverts et offres ODbL 1.0 Section 4.6

| Jeu de données                                                                                                                     | Licence     | Description                                                                                                              |
| ---------------------------------------------------------------------------------------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------ |
| [`sister-software/mailwoman-overture-divisions`](https://huggingface.co/datasets/sister-software/mailwoman-overture-divisions)     | `ODbL-1.0`  | Partie indépendante Overture Divisions du répertoire géographique de candidats Mailwoman (ODbL 1.0 section 4.6 offer)    |
| [`sister-software/mailwoman-osm-training-extract`](https://huggingface.co/datasets/sister-software/mailwoman-osm-training-extract) | `ODbL-1.0`  | Extraits d'entraînement Parquet dérivés d'OpenStreetMap (ODbL 1.0 section 4.6(a) offer)                                  |
| [`sister-software/mailwoman-osm-ni-postcode-fold`](https://huggingface.co/datasets/sister-software/mailwoman-osm-ni-postcode-fold) | `ODbL-1.0`  | Lignes de codes postaux unitaires BT d'Irlande du Nord issues du répertoire de candidats (ODbL 1.0 section 4.6(a) offer) |
| [`sister-software/mailwoman-famous-places`](https://huggingface.co/datasets/sister-software/mailwoman-famous-places)               | `CC0-1.0`   | Jeu d'évaluation multilingue de 760 requêtes de capitales, monuments et sites naturels dérivé de Wikidata                |
| [`sister-software/mailwoman-wof-gazetteer`](https://huggingface.co/datasets/sister-software/mailwoman-wof-gazetteer)               | `CC-BY-4.0` | Répertoire administratif historique Who's On First pour 7 pays et binaires FST par locale                                |
