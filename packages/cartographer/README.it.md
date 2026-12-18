<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-active.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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
