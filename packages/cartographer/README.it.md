<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-1d40bc?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/cartographer

Crea stili di mappe vettoriali MapLibre GL basati sulle mappe di base Protomaps, sui temi chiaro e scuro di Mailwoman e su overlay geospaziali pronti all'uso.

## Installazione

```sh
npm install @mailwoman/cartographer
```

Richiede Node.js `^24.22.3 || >=26.13.1`.

## Avvio rapido

Crea uno stile MapLibre GL autonomo da un tileset planetario Protomaps:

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

## Funzionalità

- **Stili di mappa di base autonomi (`createBasemapStyle`, `createNativeBasemapStyle`):** Genera oggetti `StyleSpecification` di MapLibre GL a sorgente singola per le varianti standard di Protomaps (`light`, `dark`, `white`, `grayscale`, `black`) e per i temi `mailwoman` e `mailwoman-dark` di Mailwoman con etichette localizzate.
- **Composizione di stili multi-sorgente (`StyleSpecificationComposer`):** Combina tile vettoriali di base con sorgenti opzionali per strade, edifici, copertura del suolo, alberi, batimetria e DEM del terreno, ripiegando sul tileset di base quando i tileset separati vengono omessi.
- **Palette e temi personalizzati (`MailwomanBaseFlavor`, `MailwomanDarkFlavor`, `GuideMapPalette`):** Espone varianti chiare e scure ispirate alle mappe guida giapponesi insieme a helper per font, sprite e colori.
- **Overlay geospaziali:** Include definizioni di layer MapLibre predefinite per sezioni e isolati censuari US Census TIGER (`TIGERLayers`) e livelli di disponibilità banda larga FCC (`BroadbandDataCollectionLayers`, `createBDCLayer`).
- **Helper per tile:** Esporta schemi TileJSON e utilità per le coordinate dei tile in `@mailwoman/cartographer/tiles/*`.

## Licenza

Doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale elimina gli obblighi di condivisione del codice sorgente previsti da AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
