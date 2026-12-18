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
