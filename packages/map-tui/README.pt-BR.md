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

# @mailwoman/map-tui

Explore mapas vetoriais diretamente no seu terminal — ou renderize grades braille `MapFrame` programaticamente a partir de qualquer arquivo [PMTiles](https://protomaps.com/) local ou remoto.

`@mailwoman/map-tui` decodifica Mapbox Vector Tiles, estiliza camadas visíveis do mapa base e gera quadros puros de grade de caracteres sem gravar diretamente em `stdout`. Use o navegador interativo de terminal pronto para uso ou incorpore quadros dentro do Ink e de TUIs personalizadas.

## Início rápido

Inicie o navegador interativo de mapas no terminal usando qualquer arquivo `.pmtiles` local ou arquivo `https://`:

```sh
npx @mailwoman/map-tui --tiles planet.pmtiles --lat 45.5034 --lon -122.6023 --zoom 12
```

Ou instale como biblioteca:

```sh
npm install @mailwoman/map-tui
```

Requer Node.js 24+ (`^24.22.3 || >=26.13.1`).

## Uso programático

Abra um arquivo PMTiles local ou remoto com `TileSource.open`, renderize uma janela de visualização com `MapRenderer` e converta o `MapFrame` retornado em linhas ANSI (ou leia diretamente seus buffers `chars` e `colors`):

```ts
import { frameToANSILines, MapRenderer, TileSource } from "@mailwoman/map-tui"

await using source = await TileSource.open("planet.pmtiles")
const renderer = new MapRenderer(source)

const frame = await renderer.renderFrame(
	{
		centerLon: -122.6023,
		centerLat: 45.5034,
		zoom: 12,
		columns: 80,
		rows: 24,
	},
	{
		markers: [{ lon: -122.6023, lat: 45.5034, char: "●" }],
	}
)

for (const line of frameToANSILines(frame)) {
	console.log(line)
}
```

## Controles do navegador interativo

A CLI abre na tela alternativa para preservar o histórico de rolagem do seu terminal e restaura o estado do terminal ao sair.

### Teclado

| Tecla                | Ação                               |
| -------------------- | ---------------------------------- |
| `←` `↑` `↓` `→`      | Deslocar um oitavo da visualização |
| `h` `j` `k` `l`      | Deslocar (atalhos do Vim)          |
| `+` `=` `a`          | Aumentar o zoom em um nível        |
| `-` `_` `z`          | Diminuir o zoom em um nível        |
| `q`, `Esc`, `Ctrl+C` | Sair                               |

### Mouse

Em terminais que relatam eventos do mouse, role a roda para aplicar zoom em direção ao ponteiro, arraste para mover o mapa e clique para centralizar a visualização em uma célula.

### Flags da CLI

| Flag                  | Finalidade                                                              |
| --------------------- | ----------------------------------------------------------------------- |
| `--tiles <path\|url>` | Caminho local `.pmtiles` ou URL `https://` (padrão: `$MAILWOMAN_TILES`) |
| `--lat <deg>`         | Latitude central inicial (padrão `0`)                                   |
| `--lon <deg>`         | Longitude central inicial (padrão `0`)                                  |
| `--zoom <level>`      | Nível de zoom inicial, `0`–`24` (padrão `2`)                            |
| `--help`, `-h`        | Exibir flags e atalhos de teclado                                       |
| `--version`, `-v`     | Exibir versão do pacote                                                 |

## Arquivos de blocos (tiles)

Este pacote não inclui nenhum bloco de mapa para que você controle sua própria cobertura e hospedagem. Baixe builds diários globais ou regionais em [protomaps.com/downloads](https://protomaps.com/downloads). Qualquer arquivo compatível com o esquema de camadas [protomaps-basemap](https://github.com/protomaps/basemaps) (`earth`, `water`, `roads`, `boundaries`, `places`, …) é renderizado automaticamente.

## Licença

Duplamente licenciado sob `AGPL-3.0-only OR LicenseRef-Commercial`. O licenciamento comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — consulte [mailwoman.post/license](https://mailwoman.post/license).
