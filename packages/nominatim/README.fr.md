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

# @mailwoman/nominatim

Exécutez une API de géocodage direct et inverse compatible Nominatim au-dessus de Mailwoman — sans PostgreSQL ni importations `osm2pgsql`.

Pointez n'importe quel client Nominatim existant (`geopy`, Leaflet, code HTTP personnalisé) vers `@mailwoman/nominatim` et bénéficiez immédiatement d'un géocodage structuré ainsi que d'annotations détaillées de type OpenCage.

## Démarrage rapide

Téléchargez le répertoire mondial des lieux une seule fois, puis lancez le serveur :

```sh
MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx mailwoman data pull places

MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx @mailwoman/nominatim serve --port 8080
```

Interrogez-le depuis n'importe quel client Nominatim :

```python
from geopy.geocoders import Nominatim

geo = Nominatim(domain="localhost:8080", scheme="http")
geo.geocode("1600 Pennsylvania Ave NW, Washington DC", addressdetails=True)
geo.reverse((38.8977, -77.0365))
```

Ou installez-le dans un projet Node.js :

```sh
npm install @mailwoman/nominatim @mailwoman/api-kit
```

## Points de terminaison

| Point de terminaison | Comportement                                                                   | Statut     |
| -------------------- | ------------------------------------------------------------------------------ | ---------- |
| `/`                  | Page d'accueil HTML avec index des points de terminaison et requêtes d'exemple | disponible |
| `/search`            | Géocodage direct structuré et en texte libre `q`                               | disponible |
| `/reverse`           | Géocodage inverse point-dans-polygone par `lat`/`lon`                          | disponible |
| `/status`            | Vérification d'état et dates de génération des bases de données embarquées     | disponible |
| `/openapi.json`      | Document OpenAPI 3.1 en direct                                                 | disponible |
| `/lookup`            | Résolution d'identifiants de lieux connus                                      | prévu      |

`addressdetails=1` descend jusqu'à `house_number` et `road` lorsqu'ils sont présents. Besoin d'une saisie semi-automatique au fil de la frappe ? Associez ce paquet à [`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon).

## Intégration dans votre propre serveur

`@mailwoman/nominatim` est indépendant du moteur et expose une application Hono `fetch` conforme aux standards web :

```ts
import { serveNode } from "@mailwoman/api-kit"
import { createNominatimApp, type NominatimEngine } from "@mailwoman/nominatim"

const engine: NominatimEngine = {/* search, reverse, lookup, status — backed by your Mailwoman pipeline */}

const app = createNominatimApp(engine)
serveNode({ fetch: app.fetch, port: 8080, hostname: "0.0.0.0" })
```

Un CORS permissif (`Access-Control-Allow-Origin: *`) est activé par défaut pour les clients navigateur. Passez `--no-cors` (ou `createNominatimApp(engine, { cors: false })`) derrière un proxy inverse qui gère les en-têtes CORS.

## Annotations riches et fraîcheur des données

- **`annotations` de type OpenCage :** Inclut DMS, MGRS, geohash, Maidenhead, coordonnées Mercator, heures solaires, direction de la qibla, drapeau, indicatif téléphonique et devise, ainsi que le fuseau horaire IANA, UN/LOCODE et les codes EU NUTS lorsque leurs lots sont installés.
- **Provenance intégrée dans `/status` :** Signale `data_updated` depuis le `layer_manifest` scellé de chaque base de données, accompagné d'un inventaire natif `mailwoman.artifacts` afin de connaître à tout moment les dates exactes de génération.
- **Provenance des coordonnées et attribution OSM :** Les résultats issus de points d'adresse incluent `mailwoman.coordinate_source`. Lorsqu'un opérateur associe des couches OpenStreetMap locales sous `$MAILWOMAN_DATA_ROOT/db/osm/`, les résultats concernés ajoutent automatiquement la mention ODbL dans `licence`. Les déploiements sans couches OSM n'émettent jamais de données ni de crédits OSM. Voir la [référence des interfaces HTTP](https://mailwoman.post/reference/http).

## Licence

Sous double licence `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage de code source de l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license).
