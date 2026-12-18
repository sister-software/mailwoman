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

# @mailwoman/coastal

Interrogez la cartographie National Coastal Erosion Risk Mapping (NCERM) de l'Environment Agency pour l'Angleterre à n'importe quelles coordonnées selon un scénario de gestion, un horizon temporel et une marge climatique donnés. Ce paquet fournit un lecteur SQLite rapide indexé par H3 ainsi que la chaîne de construction de `coastal-england.db`.

## Installation

```sh
npm install @mailwoman/coastal
```

Nécessite Node.js `^24.22.3 || >=26.13.1`.

## Démarrage rapide

```ts
import { CoastalErosionLookup, DEFAULT_NCERM_SCENARIO } from "@mailwoman/coastal"

using lookup = new CoastalErosionLookup({
	databasePath: "/path/to/coastal-england.db",
})

const reading = lookup.lookup(50.7433, 0.2003, DEFAULT_NCERM_SCENARIO)

if (reading.kind === "designated") {
	for (const zone of reading.designations) {
		console.log(zone.distanceM, zone.defenceType, zone.policy)
	}
}

const instability = lookup.groundInstabilityAt(50.7433, 0.2003)
```

## Relevés et scénarios

Chaque requête exige une clé de scénario et renvoie `designated` ou `unknown`. Les clés de scénario non reconnues lèvent une erreur afin qu'une faute de frappe ne se fasse jamais passer pour un résultat vide.

| Type         | Signification                                                                                                 |
| ------------ | ------------------------------------------------------------------------------------------------------------- |
| `designated` | Au moins un polygone officiel d'érosion correspondant au scénario demandé contient la coordonnée.             |
| `unknown`    | Aucun polygone d'érosion de ce scénario ne contient le point. Ce relevé n'affirme jamais l'absence de risque. |

Le NCERM ne publie pas d'emprise de zone cartographiée ; cette couche ne propose donc pas de relevé `designated_absence`. Une coordonnée située hors de tout polygone peut se trouver à l'intérieur des terres ou sur une portion de littoral non cartographiée.

Douze scénarios couvrent trois axes, identifiés sans le préfixe `NCERM_` (par exemple `NFI_2055_0CC` ou `SMP_2105_95CC`, `DEFAULT_NCERM_SCENARIO` étant fixé à `NFI_2055_0CC`) :

| Axe                 | Valeurs                                                                                       |
| ------------------- | --------------------------------------------------------------------------------------------- |
| Scénario de gestion | `NFI` (sans intervention future) ou `SMP` (avec mise en œuvre des Shoreline Management Plans) |
| Horizon temporel    | `2055` (moyen terme) ou `2105` (long terme)                                                   |
| Marge climatique    | `0CC` (situation actuelle), `70CC` (70e centile UKCP18 RCP8.5), `95CC` (95e centile)          |

Les polygones d'instabilité des sols décrivent un aléa distinct, sont stockés dans leur propre table et ne sont accessibles que via `groundInstabilityAt(latitude, longitude)`.

## Construire la base de données

Installez une fois la grille de datum britannique OSTN15 afin que la reprojection d'OSGB36 vers WGS84 reste précise au mètre près, puis construisez et vérifiez la base face au service OGC API Features de l'Environment Agency avec la CLI [`mailwoman`](https://www.npmjs.com/package/mailwoman) :

```sh
projsync --area-of-use "United Kingdom"
mailwoman gazetteer build coastal --verify
```

## Attribution des données

Les données NCERM pour l'Angleterre sont publiées sous l'Open Government Licence v3.0. Toute redistribution ou publication de résultats issus de `coastal-england.db` doit inclure cette mention :

> © Environment Agency copyright and/or database right 2025. All rights reserved.

L'Environment Agency précise que les données NCERM ne permettent pas de fournir des détails à l'échelle de propriétés individuelles et ne formulent aucune conclusion relative aux inondations. Chaque relevé inclut les limites du produit de l'autorité dans `reading.limits`.

## Licence

Double licence `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage du code source liées à l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
