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

# @mailwoman/api

Exposez l'API HTTP unifiée de Mailwoman ainsi que les API OGC conformes aux standards (Common, Features, Search et DGGS Part 1) à partir d'une seule application Hono légère, accompagnée d'une documentation OpenAPI 3.1 dynamique.

`@mailwoman/api` est indépendant du moteur et repose sur les standards web (`fetch`), ce qui permet d'exécuter la même application sur Node.js, Cloudflare Workers ou Deno. Contrairement aux paquets de compatibilité directe de Mailwoman ([`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim), [`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon) et [`@mailwoman/libpostal`](https://www.npmjs.com/package/@mailwoman/libpostal)), ses routes natives utilisent des schémas stricts validés par Zod et des enveloppes JSON cohérentes.

## Installation

```sh
npm install @mailwoman/api @mailwoman/api-kit
```

## Démarrage rapide

```ts
import { createMailwomanAPI, type MailwomanAPIEngine } from "@mailwoman/api"
import { serveNode } from "@mailwoman/api-kit"

const engine: MailwomanAPIEngine = {
	parse: async (address, opts) => {
		/* return { input, components, tree, debug } from your Mailwoman pipeline */
	},
	geocode: async (address) => {
		/* return GeocodeResult */
	},
}

const app = createMailwomanAPI(engine)
serveNode({ fetch: app.fetch, port: 9895, hostname: "0.0.0.0" })
```

Chaque méthode de `MailwomanAPIEngine` est facultative. Une méthode absente répond `501` (`/parse`) ou `503` (`/geocode`, `/batch`, `/reverse`, `/resolve`, `/reload`). `/format` est intégré au paquet via [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) et fonctionne sans aucune méthode de moteur.

Pour un serveur exclusivement OGC, importez `createOGCApp` depuis `@mailwoman/api` ou `@mailwoman/api/ogc`.

## Points d'accès

### Routes natives Mailwoman

| Point d'accès   | Méthode   | Corps / requête                                | Lorsque la méthode du moteur est absente |
| --------------- | --------- | ---------------------------------------------- | ---------------------------------------- |
| `/parse`        | GET, POST | `{ address, debug? }` ou `?address=`           | `501`                                    |
| `/parse/batch`  | POST      | `{ addresses: string[], debug?, input_mode? }` | `501`                                    |
| `/geocode`      | POST      | `{ address }`                                  | `503`                                    |
| `/batch`        | POST      | `{ addresses: string[] }`                      | `503`                                    |
| `/reverse`      | GET, POST | `{ lat, lon, layers?, limit? }` ou requête     | `503`                                    |
| `/resolve`      | POST      | `{ tree: AddressTree, opts? }`                 | `503`                                    |
| `/reload`       | POST      | —                                              | `503`                                    |
| `/format`       | POST      | `{ components, country, options? }`            | toujours disponible                      |
| `/health`       | GET       | —                                              | `200` (statut + durée de fonctionnement) |
| `/metrics`      | GET       | —                                              | toujours disponible                      |
| `/openapi.json` | GET       | —                                              | toujours disponible                      |

### Routes OGC API (Common, Features, Search, DGGS Part 1)

Montées automatiquement lorsque vous transmettez `options.ogc` :

| Point d'accès                    | Méthode | Paramètres de requête              | Notes                        |
| -------------------------------- | ------- | ---------------------------------- | ---------------------------- |
| `/`                              | GET     | `?f=json\|html`                    | Page d'accueil OGC           |
| `/conformance`                   | GET     | `?f=json\|html`                    | Classes de conformité OGC    |
| `/api`                           | GET     | `?f=json`                          | Document OpenAPI 3.1 OGC     |
| `/collections`                   | GET     | `?f=json\|html`                    | Collections enregistrées     |
| `/collections/{id}`              | GET     | `?f=json\|html`                    | Résumé d'une collection      |
| `/collections/{id}/items`        | GET     | `?bbox=&limit=&offset=&f=`         | Optionnel (`ogc.serveItems`) |
| `/search`                        | GET     | `?q=&collections=&bbox=&limit=&f=` | OGC API Search               |
| `/dggs`                          | GET     | `?f=json\|html`                    | Catalogue DGGS Part 1        |
| `/dggs/{dggrsId}`                | GET     | `?f=json\|html`                    | Métadonnées DGGRS            |
| `/dggs/{dggrsId}/zones/{zoneId}` | GET     | `?f=json\|html`                    | Résumé de zone               |

Toutes les réponses d'erreur renvoient `{ error: string, detail?: string }`. Les échecs de validation de requête sont convertis vers la même enveloppe au lieu d'exposer des erreurs Zod brutes.

## Options

Passez un second argument à `createMailwomanAPI(engine, options?)` :

- `cors` — envoie par défaut des en-têtes CORS permissifs (`Access-Control-Allow-Origin: *`, `GET, POST, OPTIONS`). Définissez `false` derrière un proxy inverse qui gère CORS.
- `bodyLimitBytes` — limite la taille du corps de requête avant mise en mémoire tampon (par défaut `2 MiB`, renvoie `413`).
- `batchMax` — limite la longueur de `addresses` sur `POST /batch` et `POST /parse/batch` (par défaut `500`, renvoie `413`).
- `osmProtection` — configure les limites de débit et quotas quotidiens par clé (`rateLimit`), la journalisation d'énumération séquentielle de numéros de rue (`enumeration`), l'exclusion des lots (`excludeFromBatch`, par défaut `true`) et l'extraction personnalisée de la clé client (`clientKey`).
- `ogc` — monte les routes OGC API Common, Features, Search et DGGS Part 1 à l'aide de votre `OGCEngine`, de `baseURL` en option, de `dggsLayerReader` en option et de `serveItems` en option (`false` par défaut).

## Provenance des coordonnées et garde-fous OpenStreetMap

Chaque `GeocodeResult` nomme textuellement son registre source dans `coordinate_source` (ou `null` pour les centroïdes administratifs, lieux ou Plus Codes) :

```json
{
	"resolution_tier": "address_point",
	"coordinate_source": { "source": "openstreetmap:nz", "release": "2026-08-06" }
}
```

Lorsqu'un moteur connecté renvoie un résultat ou une corroboration `openstreetmap:`, `@mailwoman/api` applique automatiquement quatre garde-fous sans modifier les niveaux non OSM :

- **Limite de débit et quota par clé :** limite chaque clé client à 60 résultats issus d'OSM par minute et 1 000 par jour (`429` avec `Retry-After`).
- **Exclusion des lots :** transmet `excludeOSMSources: true` sur `POST /batch` et supprime les corroborations OSM secondaires.
- **Attribution HTTP et JSON :** ajoute `X-Data-Attribution`, `Link: <https://www.openstreetmap.org/copyright>; rel="copyright"` et un objet `attribution` par résultat.
- **Journalisation d'énumération séquentielle :** suit les numéros de rue distincts par voie dans une mémoire LRU bornée et consigne des avertissements `osm_enumeration_suspected`.

## Métriques

`POST /geocode` et `POST /batch` enregistrent des instantanés de temps d'exécution via [`@mailwoman/api-kit`](https://www.npmjs.com/package/@mailwoman/api-kit). `GET /metrics` expose les percentiles de latence en temps réel et les compteurs par niveau.

## Licence

Double licence sous `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations AGPL de partage du code source — voir [mailwoman.post/license](https://mailwoman.post/license).
