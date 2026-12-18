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

# @mailwoman/soil

Interrogez les distributions de capacité des sols USDA NRCS SSURGO pour n'importe quelles coordonnées aux États-Unis. Ce paquet fournit un lecteur SQLite indexé par H3 ainsi que le pipeline de construction pour `soil.db`, en préservant les mélanges de sols multi-composants, les dates de relevé et les états d'absence explicites.

## Installation

```sh
npm install @mailwoman/soil
```

Nécessite Node.js `^24.22.3 || >=26.13.1`.

## Démarrage rapide

```ts
import { SoilCapabilityLookup } from "@mailwoman/soil"

using lookup = new SoilCapabilityLookup({
	databasePath: "/path/to/soil.db",
})

const reading = lookup.lookup(41.5868, -93.625)

if (reading.kind === "designated" && reading.distribution) {
	console.log(reading.distribution.topClass, reading.distribution.topClassShare, reading.distribution.classShares)
	console.log(reading.surveyArea?.areaSymbol, reading.surveyArea?.saverest, reading.surveyArea?.surveySourceDate)
}
```

## Fonctionnalités

- **Distributions de capacité pondérées par la surface :** La plupart des unités cartographiques SSURGO contiennent plusieurs composants pédologiques. Chaque cellule H3 de résolution 9 stocke `classShares`, `topClass`, `topClassShare`, `otherShare` et `mappedShare` afin que les appelants voient toujours quelle part d'une cellule correspond à la classe dominante.
- **Cinq états de lecture distincts :** Sépare les terres classées comme excluant la culture (classe `"8"` dans `classShares`) de `unratedShare`, `notRateableShare` (eau et roche), `noDataShare` (`NOTCOM`/`NOTPUB`) et `unknown` hors couverture relevée.
- **Provenance de relevé à double date :** Enregistre pour chaque zone de relevé la date annuelle de mise à jour tabulaire du NRCS (`saverest`) ainsi que la date du relevé de terrain sous-jacent (`surveySourceDate`), le titre et les échelles cartographiques.
- **Vocabulaire littéral des terres agricoles conditionnelles :** Préserve intégralement les chaînes de terres agricoles du NRCS avec `FarmlandScope` (`farmlandScope`) pour distinguer les terres agricoles de première qualité définies au niveau national des désignations étatiques et locales.
- **Limites explicites du produit :** Chaque lecture inclut les avertissements du NRCS limitant l'usage à la planification dans `reading.limits`, car les données SSURGO ne remplacent pas une analyse de sol sur site.

## Construire la base de données

Construisez et vérifiez une zone de relevé ou un État entier à partir de USDA Soil Data Access à l'aide de la CLI [`mailwoman`](https://www.npmjs.com/package/mailwoman) :

```sh
# Build and verify one county survey area
mailwoman gazetteer build soil --area IA153 --verify

# Build and verify an entire state
mailwoman gazetteer build soil --region IA --verify
```

## Attribution des données

Les données pédologiques sont des informations publiques publiées par le U.S. Department of Agriculture, Natural Resources Conservation Service (USDA NRCS SSURGO). Chaque base de données construite enregistre la mention demandée par l'agence dans `layer_manifest.attribution` :

> U.S. Department of Agriculture, Natural Resources Conservation Service.

## Licence

Double licence sous `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage du code source de l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
