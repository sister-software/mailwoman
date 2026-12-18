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

# @mailwoman/corpus

Construit des jeux de données d'étiquetage de séquences BIO alignés au caractère près pour l'entraînement d'analyseurs d'adresses postales. Ce paquet réunit des adaptateurs d'adresses par pays, des générateurs synthétiques de cas limites, des contrôles de politique de licence et un registre mondial des sources d'adresses au sein d'un même pipeline.

## Installation

```sh
npm install @mailwoman/corpus
```

## Démarrage rapide

```ts
import { buildCorpus, RECIPES_BY_NAME, runAdapter } from "@mailwoman/corpus"
import { readAddressSourceRegister } from "@mailwoman/corpus/source-register"
import type { CanonicalRow, LabeledRow } from "@mailwoman/corpus/types"
import { alignRow } from "@mailwoman/corpus/utils"
```

Exécutez les téléchargements et les recettes synthétiques via la CLI [`mailwoman`](https://www.npmjs.com/package/mailwoman) :

```sh
mailwoman corpus fetch geonames-postal
mailwoman corpus recipe boundary-stress --count 10000 --out /tmp/boundary-stress.jsonl
```

## Familles de sources prises en charge

| Source                | Rôle                                                                                                      |
| --------------------- | --------------------------------------------------------------------------------------------------------- |
| Registres nationaux   | Jeux de données officiels d'adresses gouvernementales tels que France BAN, Australie G-NAF et Corée Juso. |
| OpenAddresses         | Catalogues gouvernementaux ouverts de points d'adresse dans des dizaines de juridictions.                 |
| US NAD                | Enregistrements de la US National Address Database.                                                       |
| libpostal             | Dictionnaires multilingues de voies, de lieux et de composants postaux.                                   |
| Overture Maps         | Extraits mondiaux de la thématique des adresses.                                                          |
| Recettes synthétiques | Lignes d'entraînement générées pour les tests de frontières, variantes d'ordre et variations de casse.    |
| OpenStreetMap         | Extraits ODbL optionnels exclus automatiquement sous les politiques sans partage à l'identique.           |

## Fonctionnalités clés

- **Alignement BIO par décalage de caractères (`alignRow`) :** Aligne les intervalles de composants sur les chaînes d'adresses brutes plutôt que sur des copies normalisées, en mettant en quarantaine les lignes dont l'alignement échoue au lieu d'émettre des étiquettes bruitées.
- **Provenance et rôles des sources :** Marque chaque ligne avec `SourceProvenance` (`source`, `source_id`, `corpus_version`, `license`) et un `AddressRole` explicite (local, adresse postale, établissement, cabinet ou siège social).
- **Application des politiques de licence :** Évalue les expressions de licence SPDX enregistrées lors de la construction afin que `--license-policy share-alike-free` bloque les licences à partage à l'identique ou ambiguës avant que les lignes n'intègrent les ensembles d'entraînement.
- **Registre mondial des sources d'adresses (`@mailwoman/corpus/source-register`) :** Recense 250 juridictions ISO et des centaines de sources d'adresses candidates avec des vérifications auditables via `ingestEligibilityProblems()`.
- **Ingestion des structures publiques :** Fournit les listes officielles d'établissements et de bureaux de poste pour `mailwoman gazetteer build structures`.

## Paquets associés

- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural) charge et exécute des modèles entraînés d'analyse d'adresses.
- [`@mailwoman/gazetteer`](https://www.npmjs.com/package/@mailwoman/gazetteer) construit des bases de données administratives, de codes postaux et de POI.
- [`mailwoman`](https://www.npmjs.com/package/mailwoman) fournit la CLI complète et la bibliothèque d'analyse.

## Licence

Double licence sous `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage du code source de l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
