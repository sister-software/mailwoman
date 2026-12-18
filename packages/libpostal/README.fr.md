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

# @mailwoman/libpostal

Exécutez une API HTTP `/parse` et `/expand` compatible libpostal au-dessus de l'analyseur neuronal d'adresses de Mailwoman, sans chaîne d'outils C, sans compilation native de `libpostal` et sans répertoire géographique.

Lancez le serveur en une commande et pointez directement vos clients HTTP `libpostal` existants vers celui-ci.

## Démarrage rapide

```sh
npx @mailwoman/libpostal serve --port 8081
```

```sh
curl -s "http://localhost:8081/parse?query=1600+Pennsylvania+Ave+NW,+Washington+DC+20500"
# [
#   {"label":"house_number","value":"1600"},
#   {"label":"road","value":"Pennsylvania Ave NW"},
#   {"label":"city","value":"Washington"},
#   {"label":"state","value":"DC"},
#   {"label":"postcode","value":"20500"}
# ]
```

Ou installez-le dans un projet Node.js :

```sh
npm install @mailwoman/libpostal @mailwoman/api-kit
```

## Points de terminaison

| Point de terminaison | Équivalent libpostal                                                 |
| -------------------- | -------------------------------------------------------------------- |
| `/`                  | Page d'accueil HTML avec index des points de terminaison et exemples |
| `/parse`             | `parse_address` — paires ordonnées `[{ label, value }]`              |
| `/expand`            | `expand_address` — variantes normalisées déterministes               |
| `/openapi.json`      | Document OpenAPI 3.1 en direct                                       |

`/parse` et `/expand` acceptent tous deux les paramètres de requête `GET` et les corps JSON `POST`. `/parse` fait correspondre les étiquettes `ComponentTag` de Mailwoman aux étiquettes libpostal (`street` → `road`, `locality` → `city`, `region` → `state`, …) via `COMPONENT_TO_LIBPOSTAL`.

La normalisation de Mailwoman est déterministe : `/expand` renvoie donc l'entrée d'origine accompagnée de ses formes normalisées et à abréviations développées, plutôt que les hypothèses probabilistes à variantes multiples de libpostal.

## Intégration dans votre propre serveur

`createLibpostalApp` renvoie une application Hono `fetch` conforme aux standards web, prête pour Node.js, Cloudflare Workers, Deno ou Bun :

```ts
import { serveNode } from "@mailwoman/api-kit"
import { createLibpostalApp, type LibpostalEngine } from "@mailwoman/libpostal"

const engine: LibpostalEngine = {
	async parse(query) {
		/* return [{ classification, value }] from your parser */
	},
}

const app = createLibpostalApp(engine)
serveNode({ fetch: app.fetch, port: 8081, hostname: "0.0.0.0" })
```

Un CORS permissif (`Access-Control-Allow-Origin: *`) est activé par défaut pour les clients navigateur. Désactivez-le avec `--no-cors` (ou `createLibpostalApp(engine, { cors: false })`) lorsqu'un proxy inverse gère CORS.

## Provenance des données

Comme libpostal renvoie des analyses et des expansions sans coordonnées, `@mailwoman/libpostal` ne lit aucune couche de points d'adresse et ne sert aucune donnée OpenStreetMap. Pour les interfaces de géocodage incluant des champs de provenance et d'attribution, voir la [référence des interfaces HTTP](https://mailwoman.post/reference/http).

## Licence

Sous double licence `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage de code source de l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
