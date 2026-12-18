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

# @mailwoman/variant-aliases

Associe l'argot régional et les noms de marques locaux à des catégories d'équipements canoniques et à des noms d'affichage de marques en fonction de la locale de l'appelant. Transforme `servo` en `fuel` en Australie, `マクド` en `McDonald's` au Japon et `PFK` en `KFC` au Québec sans aucune dépendance externe lors de la recherche.

## Installation

```sh
npm install @mailwoman/variant-aliases
```

## Démarrage rapide

```ts
import { lookupVariantAliases } from "@mailwoman/variant-aliases"

const matches = lookupVariantAliases("servo", "en-AU")

for (const { alias, confidence } of matches) {
	const value = alias.kind === "amenity" ? alias.category : alias.brand
	console.log(value, confidence) // fuel 1
}
```

Un alias d'équipement se résout vers une catégorie telle que `fuel`. Un alias de marque se résout vers un nom d'affichage tel que `McDonald's`.

## Correspondance de locale

`lookupVariantAliases` supprime les espaces en début et fin de chaîne, met l'entrée en minuscules et compare l'expression complète avec la table d'alias embarquée. Elle n'extrait jamais de sous-chaînes d'une requête plus longue et n'applique pas de correspondance floue.

| Relation de locale               | Confiance             |
| -------------------------------- | --------------------- |
| Étiquette de locale exacte       | `1`                   |
| Sous-étiquette de langue commune | `0.5`                 |
| Langue différente                | Aucune correspondance |

La comparaison des locales est sensible à la casse : passez des étiquettes BCP 47 avec une casse cohérente telles que `en-AU` ou `fr-CA`. Par exemple, `servo` recherché avec `en-US` correspond tout de même à l'entrée `en-AU` par repli sur la langue avec un indice de confiance de `0.5`.

## API

- `lookupVariantAliases(text, locale)` renvoie les alias correspondants triés de la confiance la plus élevée à la plus faible.
- `resolveLocaleScope(locales, locale)` évalue directement la correspondance de portée de locale. Une liste de locales à `null` est sans restriction, tandis qu'une entrée restreinte sans locale détectée renvoie `null`.
- `getAllAliases()` renvoie tous les enregistrements d'alias embarqués en lecture seule.
- `VARIANT_ALIAS_VERSION` identifie la version de la table embarquée.

Pour une recherche complète dans la taxonomie des catégories et des marques, voir [`@mailwoman/poi-taxonomy`](https://www.npmjs.com/package/@mailwoman/poi-taxonomy).

## Licence

Double licence sous `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage du code source de l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
