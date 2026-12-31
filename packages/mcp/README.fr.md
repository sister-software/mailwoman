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
