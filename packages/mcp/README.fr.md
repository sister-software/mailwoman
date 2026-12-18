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

# @mailwoman/mcp

Offrez à Claude, Codex, Cursor ou tout agent compatible MCP l'analyse d'adresses hors ligne, le géocodage, la recherche de POI, l'agrégation spatiale et l'export OverpassQL via stdio.

`@mailwoman/mcp` s'exécute en tant que sous-processus local sans clé API externe et charge les poids du modèle ainsi que les bases SQLite de manière paresseuse lors du premier appel d'outil.

## Démarrage rapide

### Claude Code, Claude Desktop et Cursor (`mcpServers` JSON)

```json
{
	"mcpServers": {
		"mailwoman": {
			"command": "npx",
			"args": ["-y", "@mailwoman/mcp"],
			"env": {
				"MAILWOMAN_DATA_ROOT": "/path/to/mailwoman-data"
			}
		}
	}
}
```

### Codex CLI (`~/.codex/config.toml`)

```toml
[mcp_servers.mailwoman]
command = "npx"
args = ["-y", "@mailwoman/mcp"]

[mcp_servers.mailwoman.env]
MAILWOMAN_DATA_ROOT = "/path/to/mailwoman-data"
```

Ou installez le paquet globalement ou localement avec npm :

```sh
npm install @mailwoman/mcp
```

Exécutez `npx -y @mailwoman/mcp --help` pour afficher les options CLI (`--poi-db`, `--poi-rollups-db`, `--telecom`, `--all-tools`, `--version`).

## Outils par défaut

Chaque outil déclare les indicateurs MCP `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true` et `openWorldHint: false`.

| Outil                       | Rôle                                                                                       | Bases de données locales requises                                             |
| --------------------------- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| `mailwoman_parse`           | Analyse une adresse postale en texte libre (ou une requête POI avec `poi: true`)           | Aucune pour une analyse simple. Gazetteer lorsque `poi: true`                 |
| `mailwoman_geocode`         | Exécute la cascade de géocodage au niveau de la rue                                        | Gazetteer (`candidate.db` ou extraits WOF)                                    |
| `mailwoman_places_in_bbox`  | Liste les entités administratives intersectant une emprise WGS-84                          | `admin-global-priority.db` (plus `wof-polygons*.db` en option)                |
| `mailwoman_poi_search`      | Extrait l'intention POI et interroge `poi.db` avec pagination par emprise ou radiale       | Gazetteer et `poi.db` (découvert automatiquement sous `$MAILWOMAN_DATA_ROOT`) |
| `mailwoman_poi_aggregate`   | Classe les villes, régions ou pays selon le nombre de POI, le taux par habitant et la part | `poi-rollups.db` et `admin-global-priority.db`                                |
| `mailwoman_overpass_export` | Génère une requête OverpassQL limitée au pays à partir d'une requête POI sans appel réseau | Gazetteer pour la résolution d'ancre                                          |
| `mailwoman_layer_manifest`  | Lit le manifeste de provenance et le résumé de couverture d'une base de couche spatiale    | Chemin vers le fichier `.db`                                                  |

Lorsque `poi.db` ou `poi-rollups.db` se trouve sous `$MAILWOMAN_DATA_ROOT/db/poi/`, le serveur les détecte automatiquement. Construisez `poi-rollups.db` localement avec `mailwoman gazetteer build poi rollups`.

## Outils télécom optionnels (`--telecom`)

Passez `--telecom` (ou `--all-tools`) dans `args` pour enregistrer également quatre outils américains FCC dédiés au haut débit et aux déclarants :

| Outil                            | Rôle                                                                                         | Bases de données locales requises                                     |
| -------------------------------- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `mailwoman_bdc_filing_landscape` | Lit un recensement des déclarations `bdc.db` sur des îlots de recensement ou des cellules H3 | `bdc.db`                                                              |
| `mailwoman_plausibility_check`   | Évalue une affirmation de couverture haut débit à partir des déclarations et des POI         | `bdc.db` et `poi.db` en option. Gazetteer lors du géocodage `address` |
| `mailwoman_filer_lookup`         | Lit la table de correspondance d'identité des déclarants FCC depuis `filer.db`               | `filer.db`                                                            |
| `mailwoman_filer_family`         | Lit l'appartenance aux groupes d'entreprises depuis `filer.db`                               | `filer.db`                                                            |

## Exemples d'invites

Une fois connectés, les agents répondent aux questions spatiales directement depuis vos bases locales :

- `"Find all Chinese restaurants in London"` — appelle `mailwoman_poi_search` avec pagination par emprise de zone.
- `"Which cities in the UK have the most Chinese restaurants?"` — appelle `mailwoman_poi_aggregate` groupé par localité avec provenance d'inclusion polygonale.
- `"Which European countries have the most Chinese restaurants per capita?"` — appelle `mailwoman_poi_aggregate` avec les dénominateurs de population Who's On First et les diagnostics de couverture.
- `"Which administrative places intersect -0.2, 51.45, 0.05, 51.55?"` — appelle `mailwoman_places_in_bbox` avec les parts de couverture par polygone ou par emprise.

Consultez le [guide MCP](https://mailwoman.post/guides/use-mcp) et le [guide d'agrégation des POI](https://mailwoman.post/guides/aggregate-pois) pour les schémas complets des outils.

## Licence

Double licence sous `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations AGPL de partage du code source — voir [mailwoman.post/license](https://mailwoman.post/license).
