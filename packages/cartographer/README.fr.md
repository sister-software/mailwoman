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
