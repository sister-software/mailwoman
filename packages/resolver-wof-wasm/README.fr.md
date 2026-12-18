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

# @mailwoman/resolver-wof-wasm

Un résolveur de lieux Who's On First côté navigateur propulsé par [`@sqlite.org/sqlite-wasm`](https://www.npmjs.com/package/@sqlite.org/sqlite-wasm). Interrogez directement depuis le navigateur des bases de données SQLite hébergées de plusieurs gigaoctets grâce à des requêtes HTTP de plage d'octets multiplexées, ou ouvrez des bases plus petites en mémoire.

## Installation

```sh
npm install @mailwoman/resolver-wof-wasm @sqlite.org/sqlite-wasm
```

## Démarrage rapide

Ouvrez une base de candidats hébergée via des requêtes HTTP `Range` avec `openRangeDatabase` et interrogez-la via `WOFCandidateTableLookup` :

```ts
import { openRangeDatabase } from "@mailwoman/resolver-wof-wasm/httpvfs/database"
import { WOFCandidateTableLookup } from "@mailwoman/resolver-wof-wasm/httpvfs/resolver"

const database = await openRangeDatabase("https://example.com/candidate.db", "/sqlite")
const lookup = new WOFCandidateTableLookup(database)

const matches = await lookup.findPlace({
	text: "Springfield",
	placetype: "locality",
	country: "US",
	limit: 5,
})

lookup.close()
```

Le second argument de `openRangeDatabase` est un répertoire de même origine contenant les fichiers d'exécution SQLite préparés (`range-worker.js`, `fetch-helper.js` et `@sqlite.org/sqlite-wasm`). Appelez `stageSQLiteRuntimeAssets` depuis `@mailwoman/resolver-wof-wasm/host-assets` pendant votre build pour copier ces fichiers à l'emplacement voulu. L'hôte de la base de données doit répondre aux requêtes `Range` avec `206 Partial Content` et `Content-Range`.

## Stratégies de chargement

- **Lectures par plage d'octets (`openRangeDatabase`) :** Multiplexe les bases ouvertes dans un unique Web Worker partagé par URL de runtime préparée, adossé à un cache LRU de blocs de 64 Mio par blocs de 64 Kio. Lorsque l'isolation cross-origin (`COOP` et `COEP`) est activée, un assistant de récupération imbriqué diffuse les lectures de plages de façon asynchrone via `SharedArrayBuffer`. Lorsque le dernier descripteur est fermé, le worker partagé s'arrête et libère son tas WebAssembly.
- **Lectures de fichier complet dans le worker (`openWholeDatabase`) :** Charge une base compacte (y compris des fichiers `.gz`) en mémoire dans le worker partagé pour des index hors ligne accessibles en une seule requête.
- **FTS5 direct en mémoire (`loadSlimWOFDatabase` + `WOFWasmPlaceLookup`) :** Charge un petit fichier SQLite WOF ou un `Uint8Array` directement dans `@sqlite.org/sqlite-wasm` pour des déploiements statiques autonomes :

```ts
import { loadSlimWOFDatabase, WOFWasmPlaceLookup } from "@mailwoman/resolver-wof-wasm"
import wasmURL from "@sqlite.org/sqlite-wasm/sqlite3.wasm?url"

const { db } = await loadSlimWOFDatabase({ source: "/static/wof.db", wasmURL })
using lookup = new WOFWasmPlaceLookup({ db })

const matches = await lookup.findPlace({ text: "Springfield", placetype: "locality", country: "US" })
```

## Recherches et clients hébergés

| Sous-chemin                                     | Rôle                                                                                                  |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `@mailwoman/resolver-wof-wasm/httpvfs/database` | `openRangeDatabase`, `openWholeDatabase`, `rangeWorkerMemory`, `isSQLiteReadFailure`                  |
| `@mailwoman/resolver-wof-wasm/httpvfs/resolver` | `WOFCandidateTableLookup` et `makeRangePolygonLookup`                                                 |
| `@mailwoman/resolver-wof-wasm/host-assets`      | Assistant de build `stageSQLiteRuntimeAssets` pour Vite et les hébergeurs statiques                   |
| `@mailwoman/resolver-wof-wasm/browser-cascade`  | Cascade de sélection de repères côté navigateur alignée sur les niveaux postaux de `@mailwoman/codex` |
| `@mailwoman/resolver-wof-wasm/remote/*`         | Clients HTTP typés pour les routes hébergées d'autocomplétion, de géométrie, de POI et de rues        |

## Voir aussi

- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — résolution au niveau de l'arbre et passes de cohérence
- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) — équivalent SQLite pour Node.js
- [Documentation Mailwoman](https://mailwoman.post)

## Licence

Double licence sous `AGPL-3.0-only OR LicenseRef-Commercial`. La licence commerciale lève les obligations de partage du code source liées à l'AGPL — voir [mailwoman.post/license](https://mailwoman.post/license). Les données Who's On First sont sous licence distincte CC-BY 4.0.
