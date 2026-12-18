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

# @mailwoman/dictionaries

Accédez depuis Node à des dictionnaires d'adresses multilingues intégrés et à des métadonnées postales par pays sans gérer de téléchargements en amont. Résolvez directement les chemins des fichiers de dictionnaires ou lisez les mots vides propres à chaque langue en un seul appel de fonction.

## Installation

```sh
npm install @mailwoman/dictionaries
```

## Démarrage rapide

```ts
import { readLibPostalSingleWordStopwords, resourceDictionaryPath, sslAddressSpecsPath } from "@mailwoman/dictionaries"

const stopwords = await readLibPostalSingleWordStopwords("fr")
// Set { "la", "le", "des", … }

const streetTypesFile = resourceDictionaryPath("libpostal", "en", "street_types.txt")
const countryMetadataDir = sslAddressSpecsPath().toString()
```

## Données intégrées

- **Dictionnaires libpostal** — types de voies, indicateurs de direction, termes d'unités et mots vides par langue sous `libpostal`.
- **Métadonnées Google libaddressinput** — spécifications de format d'adresse et de code postal par pays via `sslAddressSpecsPath()`.
- **Tables de référence sélectionnées** — tables postales et toponymiques complémentaires sous `internal`.

Toutes les fonctions utilitaires de chemin résolvent les emplacements via le manifeste du paquet, de sorte que les chemins fonctionnent à l'identique dans les copies locales et dans `node_modules` installés.

## Attribution des données

- Dictionnaires [libpostal](https://github.com/openvenues/libpostal) — MIT (© 2015 openvenues).
- Métadonnées d'adresses Google [libaddressinput](https://github.com/google/libaddressinput) — Apache-2.0.
- Tables de référence dérivées de [Who's On First](https://whosonfirst.org/) — voir [whosonfirst.org/docs/licenses](https://www.whosonfirst.org/docs/licenses/).

## Licence

Double licence sous `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations AGPL de partage du code source — voir [mailwoman.post/license](https://mailwoman.post/license).
