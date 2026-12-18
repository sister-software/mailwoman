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
