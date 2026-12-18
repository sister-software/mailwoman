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

# @mailwoman/normalize

Normalisation déterministe de texte pour les adresses postales. Nettoie les formes Unicode, la ponctuation, les caractères CJK, l'espacement après les virgules et les espaces blancs tout en conservant une table `offsetMap` exacte vers la chaîne d'origine.

## Installation

```sh
npm install @mailwoman/normalize
```

## Démarrage rapide

```ts
import { normalize } from "@mailwoman/normalize"

const result = normalize("123  Main   St.,Mountain View")
console.log(result.normalized) // "123 Main St., Mountain View"
console.log(result.offsetMap[4]) // 5 (character index in raw input)
```

Chaque transformation met à jour `offsetMap` afin que les segmenteurs et analyseurs en aval rapportent toujours des intervalles dans le texte original de l'appelant.

## Transformations

`normalize(raw, opts?)` compose des passes pures et déterministes dans l'ordre :

| Passe                                              | Par défaut  | Ce qu'elle fait                                                                                  |
| -------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------ |
| Unicode NFC (`applyNFC`)                           | Activée     | Composition Unicode canonique (`skipNFC: true` la désactive)                                     |
| Normalisation CJK (`applyCjkNormalization`)        | Activée     | Convertit l'ASCII pleine chasse et les espaces idéographiques, et traite la marque postale `〒`  |
| Ponctuation (`applyPunctuation`)                   | Activée     | Normalise les guillemets typographiques et tirets tout en préservant les apostrophes             |
| Espacement des virgules                            | Activée     | Insère une espace après une virgule directement collée au texte                                  |
| Espaces blancs (`collapseWhitespace`)              | Activée     | Regroupe les espaces répétés, tabulations et espaces insécables, et supprime les espaces de bord |
| Expansion des abréviations (`expandAbbreviations`) | Optionnelle | Développe les abréviations usuelles de voies et d'orientations avec `expandAbbreviations: true`  |
| Mise en minuscules                                 | Optionnelle | Applique une mise en minuscules adaptée à la locale avec `caseFold: true`                        |

Vous pouvez également importer directement les transformations individuelles (`applyNFC`, `applyCjkNormalization`, `applyPunctuation`, `collapseWhitespace`, `expandAbbreviations`) et les utilitaires d'index (`composeMaps`, `identityMap`) depuis `@mailwoman/normalize`.

## Paquets associés

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — forme structurelle de requête et analyse des codes postaux
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — coordinateur du pipeline d'exécution par étapes
- [Documentation Mailwoman](https://mailwoman.post)

## Licence

Double licence `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage de code source de l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
