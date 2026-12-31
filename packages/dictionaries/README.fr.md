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
