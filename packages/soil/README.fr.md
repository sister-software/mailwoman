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
