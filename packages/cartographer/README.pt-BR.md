<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-1d40bc?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/cartographer

Crie estilos de mapas vetoriais MapLibre GL com mapas base do Protomaps, temas claro e escuro do Mailwoman e sobreposições geoespaciais prontas para uso.

## Instalação

```sh
npm install @mailwoman/cartographer
```

Requer Node.js `^24.22.3 || >=26.13.1`.

## Início rápido

Crie um estilo MapLibre GL independente a partir de um conjunto de tiles planetário do Protomaps:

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

## Recursos

- **Estilos de mapa base independentes (`createBasemapStyle`, `createNativeBasemapStyle`):** Gera objetos `StyleSpecification` do MapLibre GL de fonte única para os estilos padrão do Protomaps (`light`, `dark`, `white`, `grayscale`, `black`) e os temas `mailwoman` e `mailwoman-dark` do Mailwoman com rótulos localizados.
- **Composição de estilos multifonte (`StyleSpecificationComposer`):** Combina tiles vetoriais base com fontes opcionais de ruas, edifícios, cobertura do solo, árvores, batimetria e DEM de terreno, recorrendo ao conjunto de tiles base quando conjuntos separados são omitidos.
- **Paletas e temas personalizados (`MailwomanBaseFlavor`, `MailwomanDarkFlavor`, `GuideMapPalette`):** Expõe variantes clara e escura inspiradas em mapas-guia japoneses junto com auxiliares de fontes, sprites e cores.
- **Sobreposições geoespaciais:** Inclui definições de camadas MapLibre pré-construídas para setores e blocos censitários US Census TIGER (`TIGERLayers`) e níveis de disponibilidade de banda larga da FCC (`BroadbandDataCollectionLayers`, `createBDCLayer`).
- **Auxiliares de tiles:** Exporta esquemas TileJSON e utilitários de coordenadas de tiles em `@mailwoman/cartographer/tiles/*`.

## Licença

Licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. A licença comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
