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

# @mailwoman/flood

Consultez les désignations de la « Flood Map for Planning » de l'Environment Agency pour l'Angleterre avec une précision à l'échelle du bâtiment. Ce paquet fournit un lecteur SQLite rapide indexé en H3 sur les polygones officiels non simplifiés ainsi que le pipeline de construction pour `flood.db`.

## Installation

```sh
npm install @mailwoman/flood
```

Nécessite Node.js `^24.22.3 || >=26.13.1`.

## Démarrage rapide

```ts
import { FloodZoneLookup } from "@mailwoman/flood"

using lookup = new FloodZoneLookup({
	databasePath: "/path/to/flood.db",
})

const reading = lookup.lookup(51.5007, -0.1246)
console.log(reading.kind, reading.zoneCode, reading.definition?.label)
```

## Lectures

Le lecteur sépare strictement les zones désignées, les absences désignées et les territoires non cartographiés :

| Type                 | Signification                                                                                                       |
| -------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `designated`         | L'Environment Agency attribue `FZ2` ou `FZ3` à cette coordonnée, vérifiée sur des contours non simplifiés.          |
| `designated_absence` | Le point se situe dans l'emprise cartographiée de l'Angleterre en dehors de `FZ2` et `FZ3` (Flood Zone 1).          |
| `unknown`            | Le point se situe hors de l'emprise couverte en Angleterre (par exemple pays de Galles, Écosse ou Irlande du Nord). |

Chaque lecture constitue un constat relatif à la carte de l'autorité et non une évaluation individuelle du risque d'un bien. Flood Zone 1 n'apporte aucune indication sur le ruissellement de surface, les nappes phréatiques, les défaillances d'égouts ou le risque résiduel derrière les ouvrages de protection contre les crues. Chaque lecture inclut les limites déclarées par l'autorité dans `reading.limits`.

## Construire la base de données

Installez une fois la grille de datum UK OSTN15 afin que la reprojection d'OSGB36 vers WGS84 reste précise au mètre près, puis construisez et vérifiez la base face au service OGC API Features de l'Environment Agency avec la CLI [`mailwoman`](https://www.npmjs.com/package/mailwoman) :

```sh
projsync --area-of-use "United Kingdom"
mailwoman gazetteer build flood --verify
```

## Attribution des données

Les données « Flood Map for Planning » et la frontière de l'Angleterre de l'Office for National Statistics sont publiées sous l'Open Government Licence v3.0. Toute redistribution ou publication des résultats issus de `flood.db` doit mentionner les deux crédits :

> © Environment Agency copyright and/or database right 2025. All rights reserved.

> Contains National Statistics data © Crown copyright and database right 2025. Contains OS data © Crown copyright and database right 2025.

## Licence

Double licence sous `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage du code source de l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
