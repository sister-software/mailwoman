---
title: Sister Software
emoji: 📬
colorFrom: blue
colorTo: indigo
sdk: static
pinned: false
---

<p align="center">
  <a href="./README.md"><img src="https://mailwoman.post/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="https://mailwoman.post/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://mailwoman.post/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://mailwoman.post/img/badges/lang-fr-active.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="https://mailwoman.post/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://mailwoman.post/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://mailwoman.post/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://mailwoman.post/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://mailwoman.post/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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
