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

# @mailwoman/cartographer

Construisez des styles de cartes vectorielles MapLibre GL propulsés par les fonds de carte Protomaps, les thèmes clair et sombre de Mailwoman et des surcouches géospatiales prêtes à l'emploi.

## Installation

```sh
npm install @mailwoman/cartographer
```

Nécessite Node.js `^24.22.3 || >=26.13.1`.

## Démarrage rapide

Créez un style MapLibre GL autonome à partir d'un jeu de tuiles planétaire Protomaps :

```ts
import { createBasemapStyle, createNativeBasemapStyle } from "@mailwoman/cartographer"

const standalone = createBasemapStyle({
	style: "mailwoman",
	lang: "en",
	tileJSON: {
		tiles: ["https://tiles.mailwoman.post/planet.v4/{z}/{x}/{y}.mvt"],
		minzoom: 0,
		maxzoom: 15,
	},
})

const mapStyle = createNativeBasemapStyle({
	tiles: ["https://tiles.mailwoman.post/planet.v4/{z}/{x}/{y}.mvt"],
	colorMode: "dark",
	variant: "street",
	lang: "ja",
})
```

## Fonctionnalités

- **Styles de fond de carte autonomes (`createBasemapStyle`, `createNativeBasemapStyle`) :** Génère des objets `StyleSpecification` MapLibre GL à source unique pour les variantes standard de Protomaps (`light`, `dark`, `white`, `grayscale`, `black`) ainsi que les thèmes `mailwoman` et `mailwoman-dark` de Mailwoman avec libellés localisés.
- **Composition de styles multisources (`StyleSpecificationComposer`) :** Combine des tuiles vectorielles de base avec des sources optionnelles de rues, bâtiments, occupation du sol, arbres, bathymétrie et MNT de terrain, en revenant au jeu de tuiles de base lorsque les jeux séparés sont omis.
- **Palettes et thèmes personnalisés (`MailwomanBaseFlavor`, `MailwomanDarkFlavor`, `GuideMapPalette`) :** Expose des variantes claire et sombre inspirées des cartes-guides japonaises accompagnées d'utilitaires pour les polices, les sprites et les couleurs.
- **Surcouches géospatiales :** Inclut des définitions de couches MapLibre prêtes à l'emploi pour les secteurs et îlots de recensement US Census TIGER (`TIGERLayers`) et les niveaux de disponibilité haut débit de la FCC (`BroadbandDataCollectionLayers`, `createBDCLayer`).
- **Utilitaires de tuiles :** Exporte les schémas TileJSON et les utilitaires de coordonnées de tuiles sous `@mailwoman/cartographer/tiles/*`.

## Licence

Double licence sous `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage du code source liées à l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
