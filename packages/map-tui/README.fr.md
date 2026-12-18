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

# @mailwoman/map-tui

Explorez des cartes vectorielles directement dans votre terminal — ou générez par programmation des grilles braille `MapFrame` à partir de n'importe quelle archive [PMTiles](https://protomaps.com/) locale ou distante.

`@mailwoman/map-tui` décode les Mapbox Vector Tiles, met en forme les couches visibles du fond de carte et produit des trames pures de grille de caractères sans écrire directement sur `stdout`. Utilisez le navigateur terminal interactif prêt à l'emploi ou intégrez les trames dans Ink et des TUI personnalisées.

## Démarrage rapide

Lancez le navigateur cartographique interactif dans le terminal avec n'importe quel fichier `.pmtiles` local ou archive `https://` :

```sh
npx @mailwoman/map-tui --tiles planet.pmtiles --lat 45.5034 --lon -122.6023 --zoom 12
```

Ou installez-le comme bibliothèque :

```sh
npm install @mailwoman/map-tui
```

Nécessite Node.js 24+ (`^24.22.3 || >=26.13.1`).

## Utilisation programmatique

Ouvrez une archive PMTiles locale ou distante avec `TileSource.open`, effectuez le rendu d'une vue avec `MapRenderer` et convertissez le `MapFrame` renvoyé en lignes ANSI (ou lisez directement ses tampons `chars` et `colors`) :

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

## Commandes du navigateur interactif

La CLI s'ouvre sur l'écran alternatif afin de préserver l'historique de défilement de votre terminal, puis restaure l'état du terminal à la fermeture.

### Clavier

| Touche               | Action                           |
| -------------------- | -------------------------------- |
| `←` `↑` `↓` `→`      | Déplacer d'un huitième de la vue |
| `h` `j` `k` `l`      | Déplacer (raccourcis Vim)        |
| `+` `=` `a`          | Zoomer d'un niveau               |
| `-` `_` `z`          | Dézoomer d'un niveau             |
| `q`, `Esc`, `Ctrl+C` | Quitter                          |

### Souris

Dans les terminaux qui signalent les événements souris, faites défiler la molette pour zoomer vers le pointeur, faites glisser pour déplacer la carte et cliquez pour centrer la vue sur une cellule.

### Options CLI

| Option                | Rôle                                                                      |
| --------------------- | ------------------------------------------------------------------------- |
| `--tiles <path\|url>` | Chemin local `.pmtiles` ou URL `https://` (`$MAILWOMAN_TILES` par défaut) |
| `--lat <deg>`         | Latitude centrale initiale (`0` par défaut)                               |
| `--lon <deg>`         | Longitude centrale initiale (`0` par défaut)                              |
| `--zoom <level>`      | Niveau de zoom initial, `0`–`24` (`2` par défaut)                         |
| `--help`, `-h`        | Afficher les options et raccourcis clavier                                |
| `--version`, `-v`     | Afficher la version du paquet                                             |

## Archives de tuiles

Ce paquet n'embarque aucune tuile cartographique afin que vous maîtrisiez votre couverture et votre hébergement. Téléchargez des builds quotidiens mondiaux ou régionaux sur [protomaps.com/downloads](https://protomaps.com/downloads). Toute archive conforme au schéma de couches [protomaps-basemap](https://github.com/protomaps/basemaps) (`earth`, `water`, `roads`, `boundaries`, `places`, …) s'affiche automatiquement.

## Licence

Sous double licence `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage du code source de l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
