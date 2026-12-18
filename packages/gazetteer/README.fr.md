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

# @mailwoman/gazetteer

Lisez les enregistrements Who's On First (WOF), comparez la spécificité des types de lieux, parcourez les hiérarchies administratives multibranches et construisez les couches géographiques qui alimentent le géocodeur de Mailwoman.

Pour les requêtes de lieux SQLite à l'exécution, consultez [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite). Pour la résolution de segments d'adresse, consultez [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver).

## Installation

```sh
npm install @mailwoman/gazetteer
```

Nécessite Node.js `^24.22.3 || >=26.13.1`.

## Démarrage rapide

### Comparer les types de lieux

```ts
import {
	isAtLeastAsSpecific,
	isStrictlyFiner,
	placetypeSpecificity,
} from "@mailwoman/gazetteer/whosonfirst/placetypes/specificity"

isStrictlyFiner("locality", "region") // true
isAtLeastAsSpecific("locality", "locality") // true
placetypeSpecificity("custom") // null
```

Des rangs de spécificité plus élevés désignent des unités géographiques plus fines. Les deux fonctions d'aide à la comparaison retournent `null` lorsque l'un des types de lieux n'est pas classé.

### Lire un enregistrement WOF local

```ts
import { readWOFFeature, resolveWOFDataDir } from "@mailwoman/gazetteer/whosonfirst/extract-repo"

const dataDir = await resolveWOFDataDir("/data/wof-repos", "admin", "US")

if (dataDir === null) {
	throw new Error("The US administrative repository is missing")
}

const feature = await readWOFFeature(85977539, [dataDir])

if (feature !== null) {
	console.log(feature.properties["wof:name"], feature.properties["wof:placetype"])
}
```

`pluckPlacetypeSpec` ainsi que les types d'enregistrement principaux (`WOFFeature`, `WOFProperties`, `ParsedWOFPlacetype`) sont exportés depuis la racine du paquet et depuis `@mailwoman/gazetteer/whosonfirst/placetypes/admin`.

### Parcourir des hiérarchies multibranches

```ts
import { agreedHierarchyAncestors, hierarchyAncestorsInAnyBranch } from "@mailwoman/gazetteer/whosonfirst/hierarchy"

const branches = [
	{ country_id: 1, region_id: 2, county_id: 3, locality_id: 5 },
	{ country_id: 1, region_id: 2, county_id: 4, locality_id: 5 },
]

agreedHierarchyAncestors(5, branches) // [2, 1]
hierarchyAncestorsInAnyBranch(5, branches) // Map { 1 => "country", 2 => "region", 3 => "county", 4 => "county" }
```

## Construire des bases de données de répertoire géographique

Les pipelines de construction sous `@mailwoman/gazetteer/tools/*` sont exposés via la CLI [`mailwoman`](https://www.npmjs.com/package/mailwoman) :

| Commande                              | Objectif                                                                                                           |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `mailwoman gazetteer inspect sync`    | Cloner ou actualiser les dépôts de données Who's On First sous la racine configurée.                               |
| `mailwoman gazetteer build admin`     | Ingérer les données administratives WOF, Overture et GeoNames, les enrichir, les indexer et les vérifier.          |
| `mailwoman gazetteer build candidate` | Construire la base de données des candidats à partir des couches administratives et complémentaires.               |
| `mailwoman gazetteer build fts`       | Construire des index de recherche plein texte SQLite.                                                              |
| `mailwoman gazetteer build fst`       | Construire des index de noms compacts par automates finis FST v7 (formats complet et allégé pour décodeur).        |
| `mailwoman gazetteer verify`          | Vérifier une base de données de répertoire géographique construite via des contrôles de manifeste et de structure. |

Définissez `MAILWOMAN_DATA_ROOT` pour choisir l'emplacement où sont stockées les bases de données construites.

## Attribution des données

Ce paquet distribue uniquement du code. Les bases de données de répertoire géographique construites combinent des jeux de données ouverts en amont, notamment Who's On First, GeoNames et Overture Maps, chacun soumis à sa propre licence et à ses exigences d'attribution consignées dans le `layer_manifest` de chaque base de données.

## Paquets associés

- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) résout les segments d'adresse analysés par rapport aux candidats du répertoire géographique.
- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) interroge les bases de données de lieux SQLite sous Node.js.
- [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm) fournit le backend SQLite pour navigateur.
- [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) fournit les données de référence des pays et les conventions d'adressage.

## Licence

Sous double licence `AGPL-3.0-only OR LicenseRef-Commercial`. Une licence commerciale lève les obligations de partage de code source de l'AGPL — consultez [mailwoman.post/license](https://mailwoman.post/license).
