<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-1d40bc?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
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
