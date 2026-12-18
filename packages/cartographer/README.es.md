<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-active.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/cartographer

Cree estilos de mapas vectoriales MapLibre GL basados en mapas base de Protomaps, los temas claro y oscuro de Mailwoman y superposiciones geoespaciales listas para usar.

## Instalación

```sh
npm install @mailwoman/cartographer
```

Requiere Node.js `^24.22.3 || >=26.13.1`.

## Inicio rápido

Cree un estilo MapLibre GL autónomo a partir de un conjunto de teselas planetario de Protomaps:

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

## Capacidades

- **Estilos de mapa base autónomos (`createBasemapStyle`, `createNativeBasemapStyle`):** Genera objetos `StyleSpecification` de MapLibre GL de una sola fuente para las variantes estándar de Protomaps (`light`, `dark`, `white`, `grayscale`, `black`) y los temas `mailwoman` y `mailwoman-dark` de Mailwoman con etiquetas localizadas.
- **Composición de estilos multifuente (`StyleSpecificationComposer`):** Combina teselas vectoriales base con fuentes opcionales de calles, edificios, cobertura terrestre, árboles, batimetría y DEM de terreno, recurriendo al conjunto de teselas base cuando se omiten los conjuntos divididos.
- **Paletas y temas personalizados (`MailwomanBaseFlavor`, `MailwomanDarkFlavor`, `GuideMapPalette`):** Expone variantes claras y oscuras inspiradas en mapas guía japoneses junto con utilidades de fuentes tipográficas, sprites y colores.
- **Superposiciones geoespaciales:** Incluye definiciones de capas de MapLibre preconstruidas para secciones y manzanas censales US Census TIGER (`TIGERLayers`) y niveles de disponibilidad de banda ancha de la FCC (`BroadbandDataCollectionLayers`, `createBDCLayer`).
- **Utilidades de teselas:** Exporta esquemas TileJSON y utilidades de coordenadas de teselas en `@mailwoman/cartographer/tiles/*`.

## Licencia

Con licencia dual bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de divulgación de código fuente de AGPL — consulte [mailwoman.post/license](https://mailwoman.post/license).
