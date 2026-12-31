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
