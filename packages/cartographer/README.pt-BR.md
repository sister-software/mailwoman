<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-active.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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
