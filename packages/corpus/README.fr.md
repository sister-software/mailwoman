<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-active.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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
